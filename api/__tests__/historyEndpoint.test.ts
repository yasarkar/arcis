import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { GET, POST, DELETE } from '../_routes/history'

describe('/api/history endpoint', () => {
  const testWallet = '0x1111111111111111111111111111111111111111'
  const otherWallet = '0x2222222222222222222222222222222222222222'

  it('GET returns empty list when no address is specified', async () => {
    const req = new Request('http://localhost/api/history', { method: 'GET' })
    const res = await GET(req)
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.success).toBe(true)
    expect(json.transactions).toEqual([])
  })

  it('POST rejects payloads missing userAddress and recipient', async () => {
    const req = new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'send',
        amount: '10',
        tokenSymbol: 'USDC',
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('WALLET_REQUIRED')
  })

  it('POST rejects invalid userAddress format', async () => {
    const req = new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'send',
        userAddress: '0xinvalid',
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('INVALID_ADDRESS')
  })

  it('POST saves and GET retrieves a pool liquidity transaction with complete metadata', async () => {
    const poolTx = {
      type: 'add_liquidity',
      txHash: '0xabc1237890abcdef1234567890abcdef1234567890abcdef1234567890abcdef',
      amount: '100',
      tokenSymbol: 'USDC',
      sourceChain: 'Arc_Testnet',
      userAddress: testWallet,
      poolId: 'usdc-eurc-pool',
      poolName: 'USDC / EURC Pool',
      lpMinted: '98.5',
      poolShare: 1.25,
      amountB: '95',
      tokenB: 'EURC',
      usdValueAtTx: 202.6,
      status: 'success',
    }

    const postReq = new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(poolTx),
    })
    const postRes = await POST(postReq)
    expect(postRes.status).toBe(200)
    const postJson = await postRes.json()
    expect(postJson.success).toBe(true)
    expect(postJson.transaction.poolName).toBe('USDC / EURC Pool')
    expect(postJson.transaction.poolId).toBe('usdc-eurc-pool')
    expect(postJson.transaction.lpMinted).toBe('98.5')
    expect(postJson.transaction.amountB).toBe('95')
    expect(postJson.transaction.tokenB).toBe('EURC')

    // GET by connected wallet address
    const getReq = new Request(`http://localhost/api/history?address=${testWallet}`, { method: 'GET' })
    const getRes = await GET(getReq)
    expect(getRes.status).toBe(200)
    const getJson = await getRes.json()
    expect(getJson.success).toBe(true)
    expect(getJson.transactions.length).toBeGreaterThanOrEqual(1)

    const savedTx = getJson.transactions.find(
      (t: any) => t.txHash === poolTx.txHash
    )
    expect(savedTx).toBeDefined()
    expect(savedTx.userAddress).toBe(testWallet)
    expect(savedTx.poolName).toBe('USDC / EURC Pool')
    expect(savedTx.lpMinted).toBe('98.5')
    expect(savedTx.amountB).toBe('95')
    expect(savedTx.tokenB).toBe('EURC')
    expect(savedTx.usdValueAtTx).toBe(202.6)
  })

  it('GET ensures strict wallet isolation for an unrelated wallet', async () => {
    const getReq = new Request(`http://localhost/api/history?address=${otherWallet}`, { method: 'GET' })
    const getRes = await GET(getReq)
    expect(getRes.status).toBe(200)
    const getJson = await getRes.json()
    expect(getJson.success).toBe(true)
    // The pool transaction saved for testWallet must NOT show up for otherWallet
    const crossTx = getJson.transactions.find(
      (t: any) => t.txHash === '0xabc1237890abcdef1234567890abcdef1234567890abcdef1234567890abcdef'
    )
    expect(crossTx).toBeUndefined()
  })

  it('DELETE remains disabled (403 FORBIDDEN) to protect transaction immutability', async () => {
    const req = new Request('http://localhost/api/history?address=' + testWallet, { method: 'DELETE' })
    const res = await DELETE(req)
    expect(res.status).toBe(403)
  })
})

describe('/api/history pagination (P09)', () => {
  const pageWallet = '0x3333333333333333333333333333333333333333'

  async function saveTx(txHash: string, timestamp: number) {
    const req = new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'send',
        txHash,
        amount: '1',
        tokenSymbol: 'USDC',
        sourceChain: 'Arc_Testnet',
        userAddress: pageWallet,
        timestamp,
        status: 'success',
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
  }

  it('paginates with limit + cursor without repeating rows', async () => {
    const base = Date.now()
    await saveTx('0xaaa1000000000000000000000000000000000000000000000000000000000001', base + 3)
    await saveTx('0xaaa2000000000000000000000000000000000000000000000000000000000002', base + 2)
    await saveTx('0xaaa3000000000000000000000000000000000000000000000000000000000003', base + 1)

    const firstReq = new Request(`http://localhost/api/history?address=${pageWallet}&limit=2`, { method: 'GET' })
    const firstRes = await GET(firstReq)
    expect(firstRes.status).toBe(200)
    const first = await firstRes.json()
    expect(first.success).toBe(true)
    expect(first.transactions).toHaveLength(2)
    expect(first.hasMore).toBe(true)
    expect(typeof first.nextCursor).toBe('number')
    // Newest first.
    expect(first.transactions[0].timestamp).toBeGreaterThan(first.transactions[1].timestamp)

    const secondReq = new Request(
      `http://localhost/api/history?address=${pageWallet}&limit=2&cursor=${first.nextCursor}`,
      { method: 'GET' }
    )
    const secondRes = await GET(secondReq)
    const second = await secondRes.json()
    expect(second.success).toBe(true)
    const firstHashes = new Set(first.transactions.map((t: any) => t.txHash))
    for (const tx of second.transactions) {
      expect(firstHashes.has(tx.txHash)).toBe(false)
      expect(tx.timestamp).toBeLessThan(first.nextCursor)
    }
  })

  it('rejects a non-numeric cursor', async () => {
    const req = new Request(`http://localhost/api/history?address=${pageWallet}&cursor=not-a-number`, { method: 'GET' })
    const res = await GET(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.code).toBe('INVALID_CURSOR')
  })
})

// P0-2: the API used to write `pending` rows as `success` and read them back the same
// way, so an unsettled bridge was indistinguishable from a settled one on every load.
describe('/api/history status fidelity', () => {
  const statusWallet = '0x5555555555555555555555555555555555555555'
  const pendingHash = `0x${'a1'.repeat(32)}`
  const failedHash = `0x${'b2'.repeat(32)}`

  async function saveTx(txHash: string, status: string, timestamp: number) {
    const req = new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'bridge',
        txHash,
        amount: '25',
        tokenSymbol: 'USDC',
        sourceChain: 'Base_Sepolia',
        destChain: 'Arc_Testnet',
        userAddress: statusWallet,
        timestamp,
        status,
      }),
    })
    const res = await POST(req)
    expect(res.status).toBe(200)
    return res.json()
  }

  it('keeps a pending transaction pending on write and on read', async () => {
    const posted = await saveTx(pendingHash, 'pending', Date.now())
    expect(posted.transaction.status).toBe('pending')

    const getRes = await GET(new Request(`http://localhost/api/history?address=${statusWallet}`))
    const body = await getRes.json()
    const saved = body.transactions.find((tx: any) => tx.txHash === pendingHash)
    expect(saved).toBeDefined()
    expect(saved.status).toBe('pending')
  })

  it('preserves a failed transaction', async () => {
    const posted = await saveTx(failedHash, 'failed', Date.now() + 1)
    expect(posted.transaction.status).toBe('failed')

    const getRes = await GET(new Request(`http://localhost/api/history?address=${statusWallet}`))
    const body = await getRes.json()
    const saved = body.transactions.find((tx: any) => tx.txHash === failedHash)
    expect(saved).toBeDefined()
    expect(saved.status).toBe('failed')
  })
})

describe('/api/history security and integrity guards', () => {
  const secWallet = '0x6666666666666666666666666666666666666666'

  it('rejects non-EVM/non-Solana addresses, unknown types, and invalid statuses', async () => {
    const badAddr = await POST(new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'send', userAddress: 'not-an-address' }),
    }))
    expect(badAddr.status).toBe(400)
    expect((await badAddr.json()).code).toBe('INVALID_ADDRESS')

    const badType = await POST(new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'evil_op', userAddress: secWallet }),
    }))
    expect(badType.status).toBe(400)
    expect((await badType.json()).code).toBe('INVALID_TYPE')

    const badStatus = await POST(new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'send', userAddress: secWallet, status: 'bogus' }),
    }))
    expect(badStatus.status).toBe(400)
    expect((await badStatus.json()).code).toBe('INVALID_STATUS')
  })

  it('sanitizes private rows completely on GET and rejects NaN numeric metadata on POST', async () => {
    const privHash = `0x${'c4'.repeat(32)}`
    const postRes = await POST(new Request('http://localhost/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'send',
        txHash: privHash,
        amount: '999',
        tokenSymbol: 'USDC',
        sourceChain: 'Arc_Testnet',
        userAddress: secWallet,
        recipient: '0x7777777777777777777777777777777777777777',
        memo: 'top secret invoice',
        memoId: 'm-secret',
        memoIndex: 3,
        usdValueAtTx: 999,
        feeAmount: '0.01',
        poolShare: 'not-a-number',
        latencyMs: Infinity,
        isPrivate: true,
        status: 'success',
      }),
    }))
    expect(postRes.status).toBe(200)
    const posted = await postRes.json()
    expect(posted.transaction.poolShare).toBeUndefined()
    expect(posted.transaction.latencyMs).toBeUndefined()
    expect(posted.transaction.id.length).toBeGreaterThanOrEqual(16)

    const getRes = await GET(new Request(`http://localhost/api/history?address=${secWallet}&limit=abc`))
    expect(getRes.status).toBe(200)
    const body = await getRes.json()
    const saved = body.transactions.find((tx: any) => tx.txHash === privHash)
    expect(saved).toBeDefined()
    expect(saved.isPrivate).toBe(true)
    expect(saved.amount).toBe('')
    expect(saved.recipient).toBeUndefined()
    expect(saved.memo).toBeUndefined()
    expect(saved.memoId).toBeUndefined()
    expect(saved.usdValueAtTx).toBeUndefined()
    expect(saved.feeAmount).toBeUndefined()
  })

  it('paginates tied same-millisecond timestamps using nextCursorId without skipping rows', async () => {
    const tieWallet = '0x8888888888888888888888888888888888888888'
    const ts = 1_750_000_000_000
    for (const id of ['tie-a', 'tie-b', 'tie-c']) {
      const res = await POST(new Request('http://localhost/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          type: 'send',
          txHash: `0x${id.replace(/[^a-f0-9]/g, '0').padEnd(64, id === 'tie-a' ? '1' : id === 'tie-b' ? '2' : '3')}`,
          amount: '1',
          tokenSymbol: 'USDC',
          sourceChain: 'Arc_Testnet',
          userAddress: tieWallet,
          timestamp: ts,
          status: 'success',
        }),
      }))
      expect(res.status).toBe(200)
    }

    const first = await (await GET(new Request(`http://localhost/api/history?address=${tieWallet}&limit=2`))).json()
    expect(first.transactions).toHaveLength(2)
    expect(first.hasMore).toBe(true)
    expect(typeof first.nextCursor).toBe('number')
    expect(typeof first.nextCursorId).toBe('string')

    const second = await (await GET(new Request(
      `http://localhost/api/history?address=${tieWallet}&limit=2&cursor=${first.nextCursor}&cursorId=${encodeURIComponent(first.nextCursorId)}`
    ))).json()
    expect(second.transactions).toHaveLength(1)
    const seen = new Set([...first.transactions, ...second.transactions].map((tx: any) => tx.id))
    expect(seen).toEqual(new Set(['tie-a', 'tie-b', 'tie-c']))
  })
})
