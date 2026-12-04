// Left drawer over the worktree screen (the picker lives in it). Hand-rolled
// on gesture-handler's v3 hooks rather than its ReanimatedDrawerLayout,
// which always mounts its drawer (the picker would re-render on every
// streamed token while closed) and has no Reduce Motion fade.
//
// Gestures: closed, the pan only listens to touches that start in the
// EDGE_WIDTH strip on the left (hitSlop), so horizontal scrolls in the
// terminal / viewer WebViews, wide tables and text selection elsewhere never
// reach it. Open, it covers the screen and only claims leftward drags, so
// the picker's vertical scroll and taps go through. The drawer only exists
// on the worktree screen; pushed screens keep the stack's back-swipe.
//
// `open` is controlled; a drag that settles calls onOpenChange. The content
// (renderDrawer) is mounted from the first frame of an open — button or
// drag — until a close animation finishes.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AccessibilityInfo, BackHandler, Keyboard, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { GestureDetector, usePanGesture, type PanGestureActiveEvent } from 'react-native-gesture-handler'
import Animated, { ReduceMotion, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { ACTIVE_OFFSET, EDGE_WIDTH, FAIL_OFFSET_Y, dragProgress, drawerWidth, settlesOpen } from '../drawer-model'
import { c, themed } from '../theme'

const SCRIM_OPACITY = 0.5
const FADE_MS = 180

export function Drawer({
  open,
  onOpenChange,
  onOpened,
  renderDrawer,
  edgeGuardTop,
  children
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** After the open animation lands — where focus moves into the drawer. */
  onOpened?: () => void
  renderDrawer: () => ReactNode
  /** Over a WebView (terminal, viewers), WebKit's touch handling claims an
   *  edge touch before the pan's hitSlop can, so the edge swipe never opens
   *  the drawer. Set this (the y the WebView starts at) to lay a real
   *  EDGE_WIDTH strip over the left edge from there down instead; it takes
   *  the taps in that strip too, like iOS's own edge gestures. */
  edgeGuardTop?: number
  children: ReactNode
}) {
  const width = drawerWidth(useWindowDimensions().width)
  const reduceMotion = useReducedMotion()
  const progress = useSharedValue(0)
  const dragStart = useSharedValue(0)
  // Where the drawer is headed, so the `open` effect doesn't restart an
  // animation a released drag already started.
  const target = useSharedValue(0)
  const [mounted, setMounted] = useState(false)

  // A finished animation's callback hops to JS; a re-open in that gap (a
  // quick double-tap of the ☰) must not be unmounted by the stale close.
  const settled = useCallback(
    (isOpen: boolean) => {
      if (isOpen) {
        if (target.value === 1) onOpened?.()
      } else if (target.value === 0) setMounted(false)
    },
    [onOpened, target]
  )

  const animateTo = useCallback(
    (to: 0 | 1, velocityX = 0) => {
      'worklet'
      target.value = to
      const done = (finished?: boolean) => {
        'worklet'
        if (finished) scheduleOnRN(settled, to === 1)
      }
      // ReduceMotion.Never: with Reduce Motion on, the drawer fades instead
      // of sliding (see the styles), and the fade should still animate.
      progress.value = reduceMotion
        ? withTiming(to, { duration: FADE_MS, reduceMotion: ReduceMotion.Never }, done)
        : withSpring(
            to,
            { stiffness: 500, damping: 45, overshootClamping: true, velocity: velocityX / width, reduceMotion: ReduceMotion.Never },
            done
          )
    },
    [progress, target, reduceMotion, settled, width]
  )

  useEffect(() => {
    if (open) {
      setMounted(true)
      Keyboard.dismiss()
    }
    if (target.value !== (open ? 1 : 0)) animateTo(open ? 1 : 0)
  }, [open, animateTo, target])

  // Android's back button closes the drawer before it leaves the screen.
  useEffect(() => {
    if (!open) return
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onOpenChange(false)
      return true
    })
    return () => sub.remove()
  }, [open, onOpenChange])

  const beginDrag = useCallback(() => {
    setMounted(true)
    Keyboard.dismiss()
  }, [])

  // Shared by both pans. Named worklets, not a spread object: the worklets
  // Babel plugin only accepts inline or referenced callbacks in hook configs.
  const onActivate = () => {
    'worklet'
    dragStart.value = progress.value
    if (target.value === 0) scheduleOnRN(beginDrag)
  }
  const onUpdate = (e: PanGestureActiveEvent) => {
    'worklet'
    progress.value = dragProgress(dragStart.value, e.translationX, width)
  }
  const onDeactivate = (e: PanGestureActiveEvent) => {
    'worklet'
    const toOpen = settlesOpen(progress.value, e.velocityX)
    animateTo(toOpen ? 1 : 0, e.velocityX)
    scheduleOnRN(onOpenChange, toOpen)
  }
  const pan = usePanGesture({
    // Closed: only the left edge strip. Open: anywhere. With the edge
    // guard up, the guard's own pan opens it instead.
    enabled: open || edgeGuardTop === undefined,
    hitSlop: open ? undefined : { left: 0, width: EDGE_WIDTH },
    activeOffsetX: open ? -ACTIVE_OFFSET : ACTIVE_OFFSET,
    failOffsetY: [-FAIL_OFFSET_Y, FAIL_OFFSET_Y],
    onActivate,
    onUpdate,
    onDeactivate
  })
  const guardPan = usePanGesture({
    enabled: !open && edgeGuardTop !== undefined,
    activeOffsetX: ACTIVE_OFFSET,
    failOffsetY: [-FAIL_OFFSET_Y, FAIL_OFFSET_Y],
    onActivate,
    onUpdate,
    onDeactivate
  })

  const drawerStyle = useAnimatedStyle(() =>
    reduceMotion ? { opacity: progress.value, transform: [{ translateX: 0 }] } : { opacity: 1, transform: [{ translateX: (progress.value - 1) * width }] }
  )
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value * SCRIM_OPACITY }))

  const close = useCallback(() => onOpenChange(false), [onOpenChange])

  return (
    <GestureDetector gesture={pan}>
      <View style={{ flex: 1 }}>
        {children}
        {edgeGuardTop !== undefined && !open && (
          <GestureDetector gesture={guardPan}>
            <View style={[s.guard, { top: edgeGuardTop }]} />
          </GestureDetector>
        )}
        {mounted && (
          <>
            <Animated.View style={[StyleSheet.absoluteFill, s.scrim, scrimStyle]}>
              <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close worktrees" />
            </Animated.View>
            <Animated.View
              style={[s.drawer, { width }, drawerStyle]}
              // Hides the screen behind from VoiceOver while open; Escape
              // (two-finger Z) closes.
              accessibilityViewIsModal={open}
              onAccessibilityEscape={close}
            >
              {renderDrawer()}
            </Animated.View>
          </>
        )}
      </View>
    </GestureDetector>
  )
}

/** Moves VoiceOver focus to `ref` (e.g. the drawer's title) once it's on
 *  screen. */
export function useFocusOnOpen() {
  const ref = useRef<React.ComponentRef<typeof Text>>(null)
  const focus = useCallback(() => {
    const node = ref.current
    if (node) AccessibilityInfo.sendAccessibilityEvent(node, 'focus')
  }, [])
  return { ref, focus }
}

const s = themed(() => StyleSheet.create({
  guard: { position: 'absolute', left: 0, bottom: 0, width: EDGE_WIDTH, zIndex: 59 },
  scrim: { backgroundColor: '#000', zIndex: 60 },
  drawer: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    zIndex: 61,
    backgroundColor: c.panel,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 2, height: 0 }
  }
}))
