declare module '@novnc/novnc' {
  export default class RFB extends EventTarget {
    constructor(
      target: Element,
      url: string,
      options?: {
        shared?: boolean
        repeaterID?: string
        credentials?: {
          username?: string
          password?: string
          target?: string
        }
      },
    )

    qualityLevel: number
    compressionLevel: number
    background: string
    focusOnClick: boolean
    resizeSession: boolean
    scaleViewport: boolean
    viewOnly: boolean

    blur(): void
    disconnect(): void
    focus(): void
    sendKey(keysym: number, code: string, down?: boolean): void
    sendCtrlAltDel(): void
    sendCredentials(credentials: {
      username?: string
      password?: string
      target?: string
    }): void
  }
}


