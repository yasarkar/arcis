import { describe, expect, it, vi } from 'vitest'
import { parseGwei } from 'viem'
import { getDynamicArcGasOptions, getObservedArcPriorityFee } from '../arcGasService'

describe('arcGasService client routing (Mainnet & Testnet)', () => {
  it('queries eth_feeHistory on the injected client instead of the default Testnet client', async () => {
    const requestMock = vi.fn().mockResolvedValue({
      reward: [['0x3b9aca00'], ['0x77359400'], ['0xb2d05e00']], // 1, 2, 3 Gwei -> median 2 Gwei
    })
    const fakeMainnetClient = {
      chain: { id: 5042 },
      transport: { request: requestMock },
      getBlock: vi.fn().mockResolvedValue({
        extraData: '0x',
        baseFeePerGas: parseGwei('25'),
      }),
    }

    const tip = await getObservedArcPriorityFee(10, 25, fakeMainnetClient)
    expect(tip).toBe(parseGwei('2'))
    expect(requestMock).toHaveBeenCalledTimes(1)

    const gas = await getDynamicArcGasOptions(fakeMainnetClient, 'fast', 21_000n)
    expect(fakeMainnetClient.getBlock).toHaveBeenCalledTimes(1)
    expect(requestMock).toHaveBeenCalledTimes(2)
    expect(gas.effectiveBaseFee).toBe(parseGwei('25'))
    expect(gas.observedPriorityFee).toBe(parseGwei('2'))
    expect(gas.isDynamic).toBe(true)
  })
})
