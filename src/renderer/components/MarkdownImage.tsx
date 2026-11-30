import { defaultUrlTransform } from 'react-markdown'
import { JsonModeChatImageThumb } from './JsonModeChatImageThumb'
import { parseImageAlt, parseImageTitle, resolveLocalImageSrc } from '../../shared/chat-image-src'

/** Markdown `![alt](…)` in a message. An agent that just took a browser
 *  screenshot can embed it in its prose to show the thing it built — the
 *  file is on the machine running the session, so it loads over the
 *  attachment-read IPC rather than as a page-origin URL. Remote srcs are
 *  left to the browser (react-markdown's urlTransform has already
 *  sanitized the protocol by the time we see them).
 *
 *  Display size comes from a spec in the alt (`![panel|400](…)`) or the
 *  title (`![panel](… "=400x300")`) — see shared/chat-image-src. */
export function MarkdownImage({
  src,
  alt,
  title
}: {
  src?: string
  alt?: string
  title?: string
}): JSX.Element | null {
  const parsedAlt = parseImageAlt(alt)
  const parsedTitle = parseImageTitle(title)
  const local = resolveLocalImageSrc(src)
  const dimensions = parsedAlt.size ?? parsedTitle.size ?? local?.size ?? undefined
  if (local) {
    return (
      <JsonModeChatImageThumb
        path={local.path}
        mediaType={local.mediaType}
        shape="inline"
        alt={parsedAlt.alt || undefined}
        dimensions={dimensions}
      />
    )
  }
  if (!src) return null
  return (
    <img
      src={src}
      alt={parsedAlt.alt}
      title={parsedTitle.title}
      loading="lazy"
      style={
        dimensions
          ? {
              width: dimensions.widthPercent
                ? `${dimensions.widthPercent}%`
                : dimensions.width
                  ? `${dimensions.width}px`
                  : undefined,
              height: dimensions.height ? `${dimensions.height}px` : undefined
            }
          : undefined
      }
      className={dimensions ? 'max-w-full rounded' : 'max-h-64 max-w-lg rounded'}
    />
  )
}

// react-markdown's default transform blanks any src whose protocol isn't
// http(s)/mailto/xmpp/irc, which includes the file:// form of a local
// screenshot. Let those through — MarkdownImage decides what's local, and
// a bare absolute path (the form we tell agents to use) already survives
// the default transform untouched.
export function chatUrlTransform(url: string): string {
  return /^file:\/\//i.test(url) ? url : defaultUrlTransform(url)
}
