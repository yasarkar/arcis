// Session-account (enclave) signing shared by the Ask Arco executors, Arc Testnet only.
//
// Rule: once a spend may have reached the network, nobody signs it again. The hash of a locally signed
// transaction is known before it is broadcast, so a lost RPC answer still leaves evidence to check.
import {
  createWalletClient,
  encodeFunctionData,
  http,
  keccak256,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type Transport,
} from 'viem'
import { arcTestnet, ARC_METADATA } from '../../config/arcChain'
import { ERC20_ABI } from '../../config/poolsConfig'
import type { InlineExecutionReceipt, SessionCustody } from '../../types/sessionKey'
import { logger } from '../../utils/logger'
import { getResilientPublicClient } from '../rpc'
import { getEphemeralSessionAccount } from '../sessionEnclaveService'
import { getVerifiedArcReceipt, isTransactionHash } from './copilotCommon'

const log = logger.createScope('sessionSpend')

/** Validation errors a node returns instead of accepting the transaction; it never entered the network. */
const REFUSED_BY_NODE = /insufficient funds|intrinsic gas too low|exceeds block gas limit|less than block base fee/i

export function createSessionSigner(account: PrivateKeyAccount) {
  let broadcastHash: Hex | undefined
  let spendHash: Hex | undefined

  const transport: Transport = (options) => {
    const base = http(ARC_METADATA.rpcHttpUrl)(options)
    return {
      ...base,
      request: ((args: any, requestOptions?: any) => {
        if (args?.method === 'eth_sendRawTransaction') broadcastHash = keccak256(args.params[0])
        return (base.request as any)(args, requestOptions)
      }) as typeof base.request,
    }
  }
  const walletClient = createWalletClient({ account, chain: arcTestnet, transport })
  type Call = { to: Address; data: Hex }

  return {
    /** Approvals and forwards: they move nothing out of the user's control, so a failure is just an error. */
    send: (call: Call): Promise<Hex> => walletClient.sendTransaction(call),
    /** Submits a spend. If the answer to the broadcast is lost, returns the hash so its receipt decides. */
    async spend(call: Call): Promise<Hex> {
      broadcastHash = undefined
      try {
        const hash = await walletClient.sendTransaction(call)
        spendHash = hash
        return hash
      } catch (error) {
        if (!broadcastHash || REFUSED_BY_NODE.test(String((error as Error)?.message))) throw error
        log.warn('The answer to a session-account broadcast was lost; checking its hash instead of signing again:', error)
        spendHash = broadcastHash
        return broadcastHash
      }
    },
    /** Set once a spend may be on-chain. From then on the connected wallet must not be asked to repeat it. */
    get spendHash() {
      return spendHash
    },
  }
}

export type SessionSigner = ReturnType<typeof createSessionSigner>

/** The receipt for a session spend whose outcome is not known. It never offers a retry. */
export function unconfirmedSessionSpend(
  receipt: Pick<InlineExecutionReceipt, 'actionType' | 'txHash'> & Partial<InlineExecutionReceipt>,
  startTime: number
): InlineExecutionReceipt {
  return {
    id: `rcpt_pending_${Date.now()}`,
    title: 'Transaction Submitted — Status Unconfirmed',
    status: 'PENDING',
    gasUsdc: 0,
    settlementLatencyMs: Date.now() - startTime,
    timestamp: Date.now(),
    errorMessage:
      'The transaction was sent from your session account, but its result could not be confirmed. Your wallet was not asked to sign it again. Check the explorer before repeating it, so it is not paid twice.',
    ...receipt,
  }
}

/** Moves a token's whole balance from the session account to its owner and waits for the receipt. */
export async function forwardSessionToken(
  signer: Pick<SessionSigner, 'send'>,
  sessionAddress: Address,
  owner: Address,
  token: Address
): Promise<'moved' | 'empty' | 'unconfirmed'> {
  const balance = (await getResilientPublicClient('Arc_Testnet').readContract({
    address: token,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: [sessionAddress],
  })) as bigint
  if (balance <= 0n) return 'empty'
  const hash = await signer.send({
    to: token,
    data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [owner, balance] }),
  })
  if (!isTransactionHash(hash)) return 'unconfirmed'
  const receipt = await getVerifiedArcReceipt(hash, 'Session account forward')
  return receipt?.status === 'success' ? 'moved' : 'unconfirmed'
}

/** The "Move to my wallet" button: repeats a forward that did not confirm. Only ever pays the owner. */
export async function recoverSessionToken(owner: string, custody: SessionCustody): Promise<'moved' | 'empty' | 'unconfirmed'> {
  if (custody.ownerAddress && custody.ownerAddress.toLowerCase() !== owner.toLowerCase()) {
    throw new Error('These tokens belong to another wallet. Connect the wallet that opened the session.')
  }
  const account = getEphemeralSessionAccount(owner, 'copilot', custody.sessionAddress)
  if (!account || account.address.toLowerCase() !== custody.sessionAddress.toLowerCase()) {
    throw new Error('The key of this session account is not in this browser for the connected wallet. Open Ask Arco with the wallet and browser that created the session.')
  }
  return forwardSessionToken(createSessionSigner(account), account.address, owner as Address, custody.tokenAddress as Address)
}
