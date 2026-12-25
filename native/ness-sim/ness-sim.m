// ness-sim — streams an iOS Simulator's screen and injects touches/buttons.
//
// Talks to Xcode's private CoreSimulator framework directly, the same way
// Simulator.app and Meta's idb (MIT, github.com/facebook/idb) do:
//
//   * Frames: the booted device's `com.apple.framebuffer.display` IO port
//     exposes its framebuffer as an IOSurface (SimDisplayIOSurfaceRenderable).
//     We poll the surface's seed, and on change encode a JPEG with CoreImage.
//   * Input: CoreSimulator 1155+ (Xcode 27) no longer reliably delivers the
//     legacy SimulatorKit Indigo HID messages. Touches and buttons go to
//     `dtuhidd`, the CoreDevice HID daemon that runs inside every simulator,
//     over the XPC endpoints it vends through launchd_sim. Messages use
//     CoreDevice's HIDXPCService envelope
//       { messageType, isBarrier, featureIdentifier, payload }
//     with a Codable payload (IndigoDigitizerEvent / IndigoButtonEvent)
//     encoded as plain XPC dictionaries, which is what Mercury's
//     XPCObjectEncoder produces.
//
// Wire protocol with the parent (Ness main process):
//   stdout: records of [type:u8][length:u32 big-endian][payload]
//     'F'  frame:  [width:u32 BE][height:u32 BE][JPEG bytes]
//     'J'  event:  UTF-8 JSON ({"event":"ready",...}, {"event":"error",...})
//   stdin: newline-delimited JSON commands
//     {"cmd":"touch","phase":"down|move|up","x":0..1,"y":0..1}
//     {"cmd":"button","button":"home|lock|volumeUp|volumeDown|siri","phase":"down|up|press"}
//     {"cmd":"config","maxDimension":1000,"quality":0.7,"fps":30}
//     {"cmd":"refresh"}   (re-send the current frame even if unchanged)
//
// Everything here is private API and can break with any Xcode release, so
// every failure is reported as a JSON error rather than a crash, and the
// parent treats a dead helper as "simulator view unavailable".

#import <Foundation/Foundation.h>
#import <CoreImage/CoreImage.h>
#import <ImageIO/ImageIO.h>
#import <IOSurface/IOSurface.h>
#import <objc/message.h>
#import <objc/runtime.h>
#include <dlfcn.h>
#include <mach/mach_time.h>
#include <xpc/xpc.h>

// libxpc SPI used by CoreSimulator itself to wrap a launchd_sim mach port
// into an endpoint the host can connect to. The sim2host flag is required
// for messages to be delivered: without it the simulator side still creates
// the peer (dtuhidd even builds its virtual HID devices) but every message
// is silently dropped before it reaches the peer's event handler.
extern xpc_endpoint_t xpc_endpoint_create_mach_port_4sim(mach_port_t port);
extern xpc_connection_t xpc_connection_create_from_endpoint(xpc_endpoint_t endpoint);
extern void xpc_connection_enable_sim2host_4sim(xpc_connection_t connection);

#define MSG0(T, obj, sel) ((T(*)(id, SEL))objc_msgSend)(obj, sel_registerName(sel))

static dispatch_queue_t gOutQueue;

#pragma mark - Output

static void writeRecord(char type, NSData *payload) {
  dispatch_sync(gOutQueue, ^{
    uint8_t header[5];
    header[0] = (uint8_t)type;
    uint32_t len = htonl((uint32_t)payload.length);
    memcpy(header + 1, &len, 4);
    fwrite(header, 1, 5, stdout);
    fwrite(payload.bytes, 1, payload.length, stdout);
    fflush(stdout);
  });
}

static void emitJSON(NSDictionary *obj) {
  NSData *data = [NSJSONSerialization dataWithJSONObject:obj options:0 error:nil];
  if (data) writeRecord('J', data);
}

static void emitError(NSString *code, NSString *message) {
  emitJSON(@{@"event" : @"error", @"code" : code, @"message" : message ?: @""});
}

#pragma mark - CoreSimulator

static NSString *developerDir(void) {
  const char *env = getenv("DEVELOPER_DIR");
  if (env && *env) return @(env);
  NSTask *task = [NSTask new];
  task.launchPath = @"/usr/bin/xcode-select";
  task.arguments = @[ @"-p" ];
  NSPipe *pipe = [NSPipe pipe];
  task.standardOutput = pipe;
  task.standardError = [NSPipe pipe];
  @try {
    [task launch];
    [task waitUntilExit];
  } @catch (NSException *e) {
    return @"/Applications/Xcode.app/Contents/Developer";
  }
  NSString *out = [[NSString alloc] initWithData:[pipe.fileHandleForReading readDataToEndOfFile]
                                        encoding:NSUTF8StringEncoding];
  out = [out stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  return out.length ? out : @"/Applications/Xcode.app/Contents/Developer";
}

static id findDevice(NSString *udid, NSString **errorOut) {
  if (!dlopen("/Library/Developer/PrivateFrameworks/CoreSimulator.framework/CoreSimulator", RTLD_NOW)) {
    *errorOut = @"CoreSimulator.framework not found. Install Xcode and run it once.";
    return nil;
  }
  Class ctxClass = objc_getClass("SimServiceContext");
  if (!ctxClass) {
    *errorOut = @"SimServiceContext is missing from CoreSimulator";
    return nil;
  }
  NSError *err = nil;
  id ctx = ((id(*)(id, SEL, id, NSError **))objc_msgSend)(
      ctxClass, sel_registerName("sharedServiceContextForDeveloperDir:error:"), developerDir(), &err);
  if (!ctx) {
    *errorOut = [NSString stringWithFormat:@"CoreSimulator service unavailable: %@", err.localizedDescription];
    return nil;
  }
  id set = ((id(*)(id, SEL, NSError **))objc_msgSend)(ctx, sel_registerName("defaultDeviceSetWithError:"), &err);
  if (!set) {
    *errorOut = [NSString stringWithFormat:@"No default device set: %@", err.localizedDescription];
    return nil;
  }
  for (id device in MSG0(NSArray *, set, "devices")) {
    NSUUID *uuid = MSG0(NSUUID *, device, "UDID");
    if ([uuid.UUIDString caseInsensitiveCompare:udid] == NSOrderedSame) return device;
  }
  *errorOut = [NSString stringWithFormat:@"No simulator with UDID %@", udid];
  return nil;
}

// The main display is the framebuffer port whose descriptor state reports
// displayClass 0 (internal). External/CarPlay ports share the descriptor
// proxy but have no surface.
static id findMainDisplay(id device) {
  id io = MSG0(id, device, "io");
  if (!io) return nil;
  Protocol *renderable = objc_getProtocol("SimDisplayIOSurfaceRenderable");
  Protocol *stateProto = objc_getProtocol("SimDisplayDescriptorState");
  id fallback = nil;
  for (id port in MSG0(NSArray *, io, "ioPorts")) {
    id desc = MSG0(id, port, "descriptor");
    if (!desc || !renderable || ![desc conformsToProtocol:renderable]) continue;
    id state = MSG0(id, desc, "state");
    if (state && stateProto && [state conformsToProtocol:stateProto] &&
        MSG0(unsigned short, state, "displayClass") == 0) {
      return desc;
    }
    if (!fallback) fallback = desc;
  }
  return fallback;
}

#pragma mark - HID via dtuhidd

@interface DTUHIDChannel : NSObject
- (instancetype)initWithDevice:(id)device feature:(NSString *)feature messageType:(NSString *)type;
- (void)connect;
- (BOOL)sendPayload:(xpc_object_t)payload;
@end

@implementation DTUHIDChannel {
  id _device;
  NSString *_feature;
  NSString *_messageType;
  xpc_connection_t _conn;
  dispatch_queue_t _queue;
  uint64_t _lastSendNs;
}

- (instancetype)initWithDevice:(id)device feature:(NSString *)feature messageType:(NSString *)type {
  if ((self = [super init])) {
    _device = device;
    _feature = feature;
    _messageType = type;
    _queue = dispatch_queue_create("ness-sim.hid", DISPATCH_QUEUE_SERIAL);
  }
  return self;
}

- (BOOL)ensureConnected {
  if (_conn) return YES;
  NSError *err = nil;
  mach_port_t port = ((mach_port_t(*)(id, SEL, id, NSError **))objc_msgSend)(
      _device, sel_registerName("lookup:error:"), _feature, &err);
  if (port == MACH_PORT_NULL) {
    emitError(@"hid_lookup_failed",
              [NSString stringWithFormat:@"dtuhidd service %@ not found: %@", _feature, err.localizedDescription]);
    return NO;
  }
  xpc_endpoint_t endpoint = xpc_endpoint_create_mach_port_4sim(port);
  xpc_connection_t conn = endpoint ? xpc_connection_create_from_endpoint(endpoint) : NULL;
  if (!conn) {
    emitError(@"hid_connect_failed", @"Could not create the dtuhidd XPC connection");
    return NO;
  }
  __weak DTUHIDChannel *weakSelf = self;
  xpc_connection_enable_sim2host_4sim(conn);
  xpc_connection_set_target_queue(conn, _queue);
  xpc_connection_set_event_handler(conn, ^(xpc_object_t event) {
    if (xpc_get_type(event) != XPC_TYPE_ERROR) return;
    DTUHIDChannel *strongSelf = weakSelf;
    if (!strongSelf) return;
    // Interrupted/invalid: drop it and reconnect on the next send. dtuhidd
    // resets its virtual HID devices when a peer goes away.
    if (strongSelf->_conn == conn) strongSelf->_conn = NULL;
    xpc_connection_cancel(conn);
  });
  xpc_connection_activate(conn);
  _conn = conn;
  // dtuhidd creates this peer's virtual HID devices when the first message
  // arrives and only opens them ~50ms later; an event sent in that window
  // goes to a device that isn't open yet. A barrier round-trip on connect
  // means the first real event lands on a ready device.
  xpc_object_t barrier = [self envelope:xpc_dictionary_create(NULL, NULL, 0) barrier:YES];
  dispatch_semaphore_t sem = dispatch_semaphore_create(0);
  xpc_connection_send_message_with_reply(conn, barrier, dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0),
                                         ^(xpc_object_t _reply) { dispatch_semaphore_signal(sem); });
  dispatch_semaphore_wait(sem, dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC));
  return YES;
}

- (xpc_object_t)envelope:(xpc_object_t)payload barrier:(BOOL)barrier {
  xpc_object_t msg = xpc_dictionary_create(NULL, NULL, 0);
  xpc_dictionary_set_string(msg, "messageType", _messageType.UTF8String);
  xpc_dictionary_set_bool(msg, "isBarrier", barrier);
  xpc_dictionary_set_string(msg, "featureIdentifier", _feature.UTF8String);
  xpc_dictionary_set_value(msg, "payload", payload);
  return msg;
}

// Connecting costs a lookup plus a barrier round-trip (~250ms). Doing it on
// the first touch made every command behind that touch queue up and reach
// dtuhidd in one burst, and dtuhidd forwards only one event per burst, so
// the first drag degraded into a tap. Connect up front instead.
- (void)connect {
  dispatch_async(_queue, ^{ [self ensureConnected]; });
}

- (BOOL)sendPayload:(xpc_object_t)payload {
  __block BOOL ok = NO;
  dispatch_sync(_queue, ^{
    if (![self ensureConnected]) return;
    // dtuhidd forwards at most one event per burst: events that land within
    // the same instant collapse, so a synthesized click (down and up back to
    // back) or a backlog of queued moves would lose all but one. Keep sends
    // at least kMinEventGapNs apart.
    static const uint64_t kMinEventGapNs = 20 * NSEC_PER_MSEC;
    uint64_t now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
    if (self->_lastSendNs && now - self->_lastSendNs < kMinEventGapNs) {
      usleep((useconds_t)((kMinEventGapNs - (now - self->_lastSendNs)) / NSEC_PER_USEC));
    }
    xpc_connection_send_message(self->_conn, [self envelope:payload barrier:NO]);
    self->_lastSendNs = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
    ok = YES;
  });
  return ok;
}

@end

static xpc_object_t digitizerPayload(double x, double y, uint64_t eventType) {
  xpc_object_t point = xpc_dictionary_create(NULL, NULL, 0);
  xpc_dictionary_set_double(point, "x", x);
  xpc_dictionary_set_double(point, "y", y);
  xpc_object_t event = xpc_dictionary_create(NULL, NULL, 0);
  xpc_dictionary_set_value(event, "pointOne", point);
  xpc_dictionary_set_uint64(event, "eventType", eventType);  // 0 start, 1 position, 2 end
  xpc_dictionary_set_uint64(event, "edge", 0);               // none
  xpc_dictionary_set_uint64(event, "target", 0);             // mainScreen
  return event;
}

static xpc_object_t buttonPayload(uint16_t page, uint16_t usage, uint8_t state) {
  xpc_object_t event = xpc_dictionary_create(NULL, NULL, 0);
  xpc_dictionary_set_uint64(event, "usagePage", page);
  xpc_dictionary_set_uint64(event, "usageCode", usage);
  xpc_dictionary_set_uint64(event, "state", state);
  return event;
}

#pragma mark - Streamer

@interface Streamer : NSObject
@property(nonatomic) double maxDimension;
@property(nonatomic) double quality;
@property(nonatomic) double fps;
- (instancetype)initWithDevice:(id)device display:(id)display;
- (void)start;
- (void)forceFrame;
@end

@implementation Streamer {
  id _device;
  id _display;
  IOSurfaceRef _surface;
  uint32_t _lastSeed;
  BOOL _force;
  CIContext *_ci;
  dispatch_source_t _timer;
  dispatch_queue_t _queue;
  CGColorSpaceRef _srgb;
  uint64_t _lastStateCheckNs;
}

- (instancetype)initWithDevice:(id)device display:(id)display {
  if ((self = [super init])) {
    _device = device;
    _display = display;
    _maxDimension = 1000;
    _quality = 0.7;
    _fps = 30;
    _ci = [CIContext contextWithOptions:@{kCIContextCacheIntermediates : @NO}];
    _queue = dispatch_queue_create("ness-sim.frames", DISPATCH_QUEUE_SERIAL);
    _srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  }
  return self;
}

- (void)refreshSurface {
  id surface = MSG0(id, _display, "framebufferSurface");
  IOSurfaceRef ref = (__bridge IOSurfaceRef)surface;
  if (ref == _surface) return;
  if (_surface) CFRelease(_surface);
  _surface = ref ? (IOSurfaceRef)CFRetain(ref) : NULL;
  _force = YES;
}

- (void)start {
  // The surface is swapped on rotation/resize; CoreSimulator tells us.
  SEL reg = sel_registerName("registerCallbackWithUUID:ioSurfacesChangeCallback:");
  if ([_display respondsToSelector:reg]) {
    __weak Streamer *weakSelf = self;
    ((void(*)(id, SEL, NSUUID *, void (^)(id)))objc_msgSend)(_display, reg, [NSUUID UUID], ^(id _unused) {
      Streamer *s = weakSelf;
      if (!s) return;
      dispatch_async(s->_queue, ^{ [s refreshSurface]; });
    });
  }
  dispatch_sync(_queue, ^{ [self refreshSurface]; });
  [self scheduleTimer];
}

- (void)scheduleTimer {
  if (_timer) dispatch_source_cancel(_timer);
  _timer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, _queue);
  uint64_t interval = (uint64_t)(NSEC_PER_SEC / MAX(1.0, MIN(60.0, _fps)));
  dispatch_source_set_timer(_timer, dispatch_time(DISPATCH_TIME_NOW, 0), interval, interval / 10);
  __weak Streamer *weakSelf = self;
  dispatch_source_set_event_handler(_timer, ^{ [weakSelf tick]; });
  dispatch_resume(_timer);
}

- (void)setFps:(double)fps {
  _fps = fps;
  if (_timer) [self scheduleTimer];
}

- (void)forceFrame {
  dispatch_async(_queue, ^{ self->_force = YES; });
}

- (void)tick {
  // A shut-down or erased device stops changing its surface, which would
  // otherwise look exactly like an idle screen. Check about once a second
  // and exit, so the parent reports it instead of streaming a frozen frame.
  uint64_t now = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
  if (now - _lastStateCheckNs > NSEC_PER_SEC) {
    _lastStateCheckNs = now;
    if (MSG0(unsigned long, _device, "state") != 3) {
      emitError(@"not_booted", @"The simulator is not booted");
      exit(1);
    }
  }
  if (!_surface) {
    [self refreshSurface];
    if (!_surface) return;
  }
  uint32_t seed = IOSurfaceGetSeed(_surface);
  if (seed == _lastSeed && !_force) return;
  _lastSeed = seed;
  _force = NO;
  @autoreleasepool {
    [self encodeAndEmit];
  }
}

- (void)encodeAndEmit {
  size_t w = IOSurfaceGetWidth(_surface), h = IOSurfaceGetHeight(_surface);
  if (w == 0 || h == 0) return;
  CIImage *image = [CIImage imageWithIOSurface:_surface];
  double scale = 1.0;
  double longest = (double)MAX(w, h);
  if (_maxDimension > 0 && longest > _maxDimension) scale = _maxDimension / longest;
  if (scale < 1.0) {
    image = [image imageByApplyingTransform:CGAffineTransformMakeScale(scale, scale)
                   highQualityDownsample:YES];
  }
  CGRect extent = CGRectIntegral(image.extent);
  CGImageRef cg = [_ci createCGImage:image fromRect:extent format:kCIFormatBGRA8 colorSpace:_srgb];
  if (!cg) return;
  NSMutableData *jpeg = [NSMutableData data];
  CGImageDestinationRef dest =
      CGImageDestinationCreateWithData((__bridge CFMutableDataRef)jpeg, CFSTR("public.jpeg"), 1, NULL);
  if (dest) {
    CGImageDestinationAddImage(dest, cg, (__bridge CFDictionaryRef) @{
      (__bridge NSString *)kCGImageDestinationLossyCompressionQuality : @(_quality)
    });
    CGImageDestinationFinalize(dest);
    CFRelease(dest);
  }
  uint32_t dims[2] = {htonl((uint32_t)CGImageGetWidth(cg)), htonl((uint32_t)CGImageGetHeight(cg))};
  CGImageRelease(cg);
  NSMutableData *record = [NSMutableData dataWithBytes:dims length:sizeof(dims)];
  [record appendData:jpeg];
  writeRecord('F', record);
}

@end

#pragma mark - Commands

static DTUHIDChannel *gDigitizer;
static DTUHIDChannel *gButtons;
static Streamer *gStreamer;

static double clamp01(double v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

// HID usage (page, code) per hardware button. Home is the consumer "Menu"
// usage; Lock is the consumer "Power" usage (the side button on Face ID
// devices); Siri is the telephony page's "Voice Command" usage the
// accessory keyboards use.
static BOOL buttonUsage(NSString *name, uint16_t *page, uint16_t *code) {
  NSDictionary<NSString *, NSArray<NSNumber *> *> *map = @{
    @"home" : @[ @0x0C, @0x40 ],
    @"lock" : @[ @0x0C, @0x30 ],
    @"volumeUp" : @[ @0x0C, @0xE9 ],
    @"volumeDown" : @[ @0x0C, @0xEA ],
    @"siri" : @[ @0x0C, @0xCF ],
  };
  NSArray<NSNumber *> *pair = map[name];
  if (!pair) return NO;
  *page = pair[0].unsignedShortValue;
  *code = pair[1].unsignedShortValue;
  return YES;
}

static void handleCommand(NSDictionary *cmd) {
  NSString *name = cmd[@"cmd"];
  if ([name isEqualToString:@"touch"]) {
    NSString *phase = cmd[@"phase"];
    uint64_t type = [phase isEqualToString:@"down"] ? 0 : [phase isEqualToString:@"up"] ? 2 : 1;
    // Normalized 0..1 screen coordinates: dtuhidd hands the point straight
    // to IOHIDEventCreateDigitizerFingerEvent, which takes normalized values.
    double x = clamp01([cmd[@"x"] doubleValue]), y = clamp01([cmd[@"y"] doubleValue]);
    [gDigitizer sendPayload:digitizerPayload(x, y, type)];
  } else if ([name isEqualToString:@"button"]) {
    uint16_t page, code;
    if (!buttonUsage(cmd[@"button"], &page, &code)) {
      emitError(@"bad_button", [NSString stringWithFormat:@"Unknown button %@", cmd[@"button"]]);
      return;
    }
    NSString *phase = cmd[@"phase"] ?: @"press";
    // HIDButtonState: 1 = down, 2 = up.
    if ([phase isEqualToString:@"down"] || [phase isEqualToString:@"press"])
      [gButtons sendPayload:buttonPayload(page, code, 1)];
    if ([phase isEqualToString:@"press"]) usleep(80 * 1000);
    if ([phase isEqualToString:@"up"] || [phase isEqualToString:@"press"])
      [gButtons sendPayload:buttonPayload(page, code, 2)];
  } else if ([name isEqualToString:@"config"]) {
    if (cmd[@"maxDimension"]) gStreamer.maxDimension = [cmd[@"maxDimension"] doubleValue];
    if (cmd[@"quality"]) gStreamer.quality = clamp01([cmd[@"quality"] doubleValue]);
    if (cmd[@"fps"]) gStreamer.fps = [cmd[@"fps"] doubleValue];
    [gStreamer forceFrame];
  } else if ([name isEqualToString:@"refresh"]) {
    [gStreamer forceFrame];
  } else {
    emitError(@"bad_command", [NSString stringWithFormat:@"Unknown command %@", name]);
  }
}

static void readCommands(void) {
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE, 0), ^{
    char *line = NULL;
    size_t cap = 0;
    ssize_t n;
    while ((n = getline(&line, &cap, stdin)) > 0) {
      @autoreleasepool {
        NSData *data = [NSData dataWithBytes:line length:(NSUInteger)n];
        id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
        if ([obj isKindOfClass:NSDictionary.class]) handleCommand(obj);
      }
    }
    // Parent closed stdin: it's gone or wants us gone.
    exit(0);
  });
}

int main(int argc, const char **argv) {
  @autoreleasepool {
    gOutQueue = dispatch_queue_create("ness-sim.out", DISPATCH_QUEUE_SERIAL);
    signal(SIGPIPE, SIG_IGN);
    NSString *udid = nil;
    for (int i = 1; i < argc - 1; i++) {
      if (!strcmp(argv[i], "--udid")) udid = @(argv[i + 1]);
    }
    if (!udid) {
      fprintf(stderr, "usage: ness-sim --udid <UDID>\n");
      return 2;
    }
    NSString *error = nil;
    id device = findDevice(udid, &error);
    if (!device) {
      emitError(@"no_device", error);
      return 1;
    }
    if (MSG0(unsigned long, device, "state") != 3) {
      emitError(@"not_booted", @"The simulator is not booted");
      return 1;
    }
    id display = findMainDisplay(device);
    if (!display) {
      emitError(@"no_display", @"The simulator has no framebuffer display port");
      return 1;
    }
    gDigitizer = [[DTUHIDChannel alloc] initWithDevice:device
                                               feature:@"com.apple.coredevice.feature.remote.hid.digitizer"
                                           messageType:@"IndigoDigitizerEvent"];
    gButtons = [[DTUHIDChannel alloc] initWithDevice:device
                                             feature:@"com.apple.coredevice.feature.remote.hid.button"
                                         messageType:@"IndigoButtonEvent"];
    [gDigitizer connect];
    [gButtons connect];
    gStreamer = [[Streamer alloc] initWithDevice:device display:display];
    [gStreamer start];

    CGSize size = ((CGSize(*)(id, SEL))objc_msgSend)(display, sel_registerName("displaySize"));
    emitJSON(@{
      @"event" : @"ready",
      @"udid" : udid,
      @"name" : MSG0(NSString *, device, "name") ?: @"",
      @"displayWidth" : @(size.width),
      @"displayHeight" : @(size.height),
    });
    readCommands();
    dispatch_main();
  }
}
