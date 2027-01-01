export type ProxyFormValues = {
  name: string
  proxy: string
  proxyType: string
  country?: string
  maxProfiles: number
}

export type ProxyItem = ProxyFormValues & { id: string }
