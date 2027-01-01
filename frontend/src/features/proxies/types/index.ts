export type ProxyFormValues = {
  name: string
  proxy: string
  proxyType: string
  maxProfiles: number
}

export type ProxyItem = ProxyFormValues & { id: string }
