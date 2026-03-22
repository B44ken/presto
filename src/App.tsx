import { App, Btn, Card, Col, D, Input, Muted, Row } from 'b44ui'
import { FormEvent, useState } from 'react'

type Event = { media: string, time: string, amt: number, balance: number }

const post = async <T,>(path: string, body: unknown): Promise<T> => {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res?.text().then(JSON.parse)
  if (!res.ok) throw new Error(data?.message || text || `request failed: ${res.status}`)
  return data
}

export default () => {
  const [email, setEmail] = useState('')
  const [passwd, setPasswd] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [evs, setEvs] = useState<Event[]>([])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setPending(true)
    setError('')

    try {
      if (passwd) await post('/api/login', { email, passwd })
      setEvs(await post<Event[]>('/api/events', { email }))
    } catch (err) { err?.message || 'request failed' }

    setPending(false)
  }

  return <App width={400}>
    <Card>
      <h1>presto events</h1>
      <form onSubmit={submit}>
        <Col>
          <Input value={email} onChange={e => setEmail(e.target.value)} placeholder='email' required />
          <Input type='password' value={passwd} onChange={e => setPasswd(e.target.value)} placeholder='password' />
          <Btn type='submit' disabled={pending}>{pending ? 'loading...' : 'get events'}</Btn>
        </Col>
      </form>

      {!error || <Muted>{error}</Muted>}
    </Card>

    {!evs.length || <Col>
      {evs.map(ev => <Card key={ev.time}>
        <Row>
          <D grow>{new Date(ev.time).toLocaleString()}</D> <b>${ev.amt.toPrecision(3)}</b> 
        </Row>
      </Card>)}
    </Col>}
  </App>
}
