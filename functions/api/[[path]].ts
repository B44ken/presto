const baseUrl = 'https://prestocardprodb2c.b2clogin.com/b2cprestocard.net'
const policy = 'B2C_1A_MOBILE_SIGNINUP'
const clientId = '50884dae-ae77-4a34-b823-78a994245f8d'
const redirectUri = 'msauth://com.metrolinx.presto.android.consumerapp/uM0KHYczyyjCulP7q1d83n4icUM%3D'
const scope = [
  'openid',
  'offline_access',
  'https://b2cprestocard.net/PFM/api/security',
  'https://b2cprestocard.net/PFM/api/sales',
  'https://b2cprestocard.net/PFM/api/Product',
  'https://b2cprestocard.net/PFM/api/media',
  'https://b2cprestocard.net/PFM/api/info',
  'https://b2cprestocard.net/PFM/api/customer',
  'https://b2cprestocard.net/PFM/api/account',
  'https://b2cprestocard.net/PFM/api/nfc',
  'https://b2cprestocard.net/PFM/api/PNS',
].join(' ')

const tokenUrl = `${baseUrl}/${policy}/oauth2/v2.0/token`
const key = (email: string) => btoa(email)
const apiHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  DeviceID: crypto.randomUUID().replaceAll('-', ''),
  'Ocp-Apim-Subscription-Key': '4464e49440d644d2962d6796ec93571a',
  ClientId: 'PrestoMobileAppResourceOwnerClient',
  MediaType: 'CRDNC',
  'Ocp-Apim-Trace': 'false',
  ChannelType: 'SELF_MOBILE_APP',
  'Content-Type': 'application/json',
})

const decodeJwt = (token: string) => JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - token.split('.')[1].length % 4) % 4)))
const tokenLive = (tokens: any) => tokens?.access_token && decodeJwt(tokens.access_token).exp > Date.now() / 1000 + 60
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } })
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
const pkce = async () => {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(32))
  const verifier = base64url(verifierBytes)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  return { verifier, challenge: base64url(digest) }
}

const readRefresh = async (kv: KVNamespace, email: string) => {
  const tokens = await kv.get(key(email))
  return tokens ? JSON.parse(tokens) : null
}

const saveRefresh = async (kv: KVNamespace, email: string, tokens: any) => {
  await kv.put(key(email), JSON.stringify(tokens))
  return tokens
}

const getSetCookies = (res: Response) => {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] }
  return headers.getSetCookie ? headers.getSetCookie() : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie') as string] : [])
}

const mergeCookies = (jar: Map<string, string>, res: Response) => {
  for (const cookie of getSetCookies(res)) {
    const [pair] = cookie.split(';', 1)
    const i = pair.indexOf('=')
    const name = pair.slice(0, i)
    const value = pair.slice(i + 1)
    jar.set(name, value)
  }
  return [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
}

const settings = (html: string) => JSON.parse(html.match(/var SETTINGS =\s*(\{.*?\});/s)?.[1] || 'null')

const authorize = async (email: string, password: string) => {
  const { verifier, challenge } = await pkce()
  const cookies = new Map<string, string>()

  const auth = await fetch(`${baseUrl}/${policy}/oauth2/v2.0/authorize?` + new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope,
    state: 'abc',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  }), { headers: { 'user-agent': 'Mozilla/5.0' } })

  let cookie = mergeCookies(cookies, auth)
  const page = settings(await auth.text())
  const tx = page.transId
  const pagePolicy = page.hosts.policy
  const csrf = page.csrf

  const check = await fetch(`${baseUrl}/${pagePolicy}/SelfAsserted?tx=${tx}&p=${pagePolicy}`, {
    method: 'POST',
    headers: {
      accept: 'application/json, text/javascript, */*; q=0.01',
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'x-csrf-token': csrf,
      'x-requested-with': 'XMLHttpRequest',
      cookie,
    },
    body: new URLSearchParams({
      request_type: 'RESPONSE',
      signInName: email,
      password,
    }),
  })

  cookie = mergeCookies(cookies, check)
  const result = await check.json() as any
  if (result.status !== '200') throw new Error(result.message || 'wrong email or password')

  const confirmed = await fetch(`${baseUrl}/${pagePolicy}/api/CombinedSigninAndSignup/confirmed?rememberMe=true&csrf_token=${csrf}&tx=${tx}&p=${pagePolicy}`, {
    redirect: 'manual',
    headers: { cookie },
  })

  const location = confirmed.headers.get('location') || ''
  return {
    code: new URL(location).searchParams.get('code'),
    code_verifier: verifier,
  }
}

const exchangeCode = async (code: string, codeVerifier: string) => {
  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
      scope,
    }),
  })

  return res.json()
}

const makeRefresh = async (email: string, password: string) => {
  const grant = await authorize(email, password)
  return exchangeCode(grant.code, grant.code_verifier)
}

const poll = async (refresh: string) => {
  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refresh,
      scope,
    }),
  })

  return res.json()
}

const makeToken = async (kv: KVNamespace, email: string) => {
  const tokens = await readRefresh(kv, email)
  if (!tokens) throw new Error('no refresh for ' + email)
  if (tokenLive(tokens)) return tokens
  return saveRefresh(kv, email, await poll(tokens.refresh_token))
}

const medias = async (token: string) => {
  const dpans = decodeJwt(token).medias.map((media: string) => JSON.parse(media).mediaId)
  const res = await fetch('https://atscustomerciam.prestoprod.net/v3/media/get', {
    method: 'POST',
    headers: apiHeaders(token),
    body: JSON.stringify({
      language: 'EN_CA',
      mediaInputs: dpans.map((dpan: string) => ({ dpan, mediaType: 'CRDNC' })),
    }),
  })

  const body = await res.json() as any
  return body.mediaList.map((media: any) => media.mediaInfo)
}

const mediaEvents = async (token: string, media: any) => {
  const res = await fetch('https://atscustomerciam.prestoprod.net/v3/media/getEvents', {
    method: 'POST',
    headers: apiHeaders(token),
    body: JSON.stringify({
      mediaInput: {
        dpan: media.dpan,
        fpan: media.fpan,
        versionNbr: '0',
        mediaType: 'CRDNC',
      },
      recordsReturned: '50',
      endTime: '2040-01-01T00:00:00Z',
      startTime: '1900-01-22T15:38:33.79Z',
      actionItemType: [],
    }),
  })

  const body = await res.json() as any
  return body.events
    .filter((event: any) => event.discriminator === 'Usage')
    .map((event: any) => ({ media: media.dpan, time: event.tapTime, amt: event.tripPrice / 100, balance: event.newEpurseBalance / 100 }))
}

const events = async (token: string) => {
  const all = await Promise.all((await medias(token)).map(media => mediaEvents(token, media)))
  return all.flat().sort((a, b) => b.time.localeCompare(a.time))
}

export const handleRequest = async (req: Request, env: { presto: KVNamespace }): Promise<Response> => {
  const url = new URL(req.url)
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 })

  if (url.pathname === '/api/login') {
    const { email, passwd } = await req.json() as any
    return json(await saveRefresh(env.presto, email, await makeRefresh(email, passwd)))
  }

  if (url.pathname === '/api/poll') {
    const { email } = await req.json() as any
    return json(await makeToken(env.presto, email))
  }

  if (url.pathname === '/api/medias') {
    const { email } = await req.json() as any
    return json(await medias((await makeToken(env.presto, email)).access_token))
  }

  if (url.pathname === '/api/events') {
    const { email } = await req.json() as any
    return json(await events((await makeToken(env.presto, email)).access_token))
  }

  return new Response('404 on api ' + req.url, { status: 404 })
}

export const onRequest = ({ request, env }: { request: Request, env: { presto: KVNamespace } }) => handleRequest(request, env)
