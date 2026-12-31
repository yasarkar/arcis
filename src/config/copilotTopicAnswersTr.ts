// Turkish versions of the fixed Ask Arco answers in copilotTopicAnswers.ts. The types make a missing
// one a compile error. Change a fact in both files; figures come from the same helpers, never typed here.
import {
  MAINNET_ANSWER_FOR_TOPIC,
  MAINNET_TOPIC_ANSWERS,
  PAID_REPORT_SERVICE,
  TESTNET_TOPIC_ANSWERS,
  X402_PROTOCOL_FEE_LABEL,
  arcNetworkDetails,
  gatewayChainList,
  publicArcRpcUrl,
  servicePriceLabel,
  type CopilotTopicId,
} from './copilotTopicAnswers.js'
import { getBridgeSelectableChainsForMode } from './bridgeConfig.js'
import { getSendProtocolFee } from './fees.js'
import { getActiveArcChain, type NetworkMode } from './networks/networkRegistry.js'
import type { CopilotLanguage } from '../utils/copilotLanguage.js'

const arcTestnet = getActiveArcChain('testnet')
const testnetGateway = gatewayChainList('testnet')
const mainnetGateway = gatewayChainList('mainnet')
const mainnetBridgeCount = getBridgeSelectableChainsForMode('mainnet').length

function sendPlatformFeeTr(): string {
  const fees = (['standard', 'fast', 'turbo'] as const).map(getSendProtocolFee)
  return fees.every((fee) => fee === 0)
    ? 'Arcis Standard, Fast ve Turbo hızlarında platform ücreti almaz.'
    : `Platform ücreti: Standard ${fees[0]} USDC, Fast ${fees[1]} USDC, Turbo ${fees[2]} USDC.`
}

const GATEWAY_DEPOSIT_TIMING_TR =
  'Circle, yatırılan tutarı kaynak ağ onayladıktan sonra bakiyeye ekler: Arc, Avalanche, Polygon veya Solana\'da saniyeler; Ethereum, Base, Arbitrum, OP, Unichain ve World Chain\'de yaklaşık 13-19 dakika sürer.'

const NO_AUDIT_NOTE_TR =
  'Arcis kontratları için elimde yayımlanmış bir denetim raporu yok; bu yüzden onlara "denetlenmiş" demiyorum.'

const BORROW_TR = `Borrow, Earn &amp; Borrow sekmesindedir ve gerçek para kullanır.

• <strong>Nasıl çalışır:</strong> Bir Morpho veya Aave V4 piyasasına teminat yatırır, karşılığında başka bir token borç alırsınız.

• <strong>Health factor:</strong> Teminatınızı borcunuzla karşılaştırır. 1'e düşerse teminatınız tasfiye edilebilir.

• <strong>Neler değiştirir:</strong> Teminatın fiyatı, borç faizi ve yeni aldığınız borç.

• <strong>Nasıl başlanır:</strong> Önizleme için <code>/borrow</code> yazın, sonra imzadan önce piyasayı Earn &amp; Borrow sekmesinde inceleyin.`

const TESTNET_TR: Record<CopilotTopicId, string> = {
  whatIsArcis: `Arcis, Arc üzerinde çalışan bir DeFi uygulamasıdır. Swap, köprü, gönderim, getiri ve yapay zekâ servislerini tek yerde toplar.

<strong>Öne çıkanlar:</strong>

• <strong>Gas ücreti USDC ile ödenir:</strong>
Arc'ta ağ ücretleri USDC ile ödenir (işlem başına ~0,005 $). ETH tutmanız gerekmez.

• <strong>Hızlı kesinlik:</strong>
Arc'ta işlemler bir saniyeden kısa sürede kesinleşir.

• <strong>Circle Gateway:</strong>
${testnetGateway.count} ağda geçerli tek bir USDC bakiyesi kullanırsınız.

• <strong>Real-Yield Vault (af-USDC):</strong>
ERC-4626 vault'una USDC yatırırsınız. Getiri, protokolün vault'a ödediği USDC'dir; oranı değişir ve garanti edilmez.

• <strong>x402 yapay zekâ servisleri:</strong>
Çağrı başına USDC ile ödenen analiz servisleri (yalnızca Testnet). Fiyatı görür ve her çağrıyı siz onaylarsınız.`,

  gettingStarted: `Arcis'e başlarken anahtarlarınız sizde kalır. Arc'ta ETH gerekmez: ağ ücreti USDC ile ödenir.

<strong>4 adımda başlangıç:</strong>

1. <strong>Cüzdanınızı bağlayın:</strong>
Üst menüden <strong>Connect Wallet</strong> düğmesine basın. Tarayıcı cüzdanları (MetaMask, Rabby, Coinbase Wallet, Rainbow) ve <strong>Circle Wallet</strong> desteklenir.

2. <strong>Arc Testnet'e geçin:</strong>
Cüzdanınız <strong>${arcTestnet.name}</strong> ağına bağlanmanızı ister (Chain ID: <code>${arcTestnet.id}</code>, RPC: <code>${publicArcRpcUrl('testnet')}</code>).

3. <strong>Testnet USDC alın:</strong>
Üst menüdeki <strong>Faucet</strong> düğmesiyle ücretsiz Testnet USDC isteyin. Bu USDC hem işlem tutarınız hem de gas ücretiniz için kullanılır.

4. <strong>İlk işleminizi yapın:</strong>
<code>/swap 10 USDC to EURC</code> yazın, <code>/vault</code> ile USDC yatırın ya da benden bir portföy stratejisi isteyin.`,

  bringUsdc: `USDC'yi Arc'a getirmenin iki yolu var:

<strong>1. Circle Gateway (tek bakiye):</strong>
• <strong>Tek bakiye:</strong> Solana Devnet dahil ${testnetGateway.count} test ağında geçerli bir USDC bakiyesi.
• <strong>Önce yatırın:</strong> ${GATEWAY_DEPOSIT_TIMING_TR} Sonrasında Arc'ta saniyeler içinde harcayabilirsiniz.
• Yatırmak ve yönetmek için <strong>Unified Balance</strong> sekmesini açın.

<strong>2. Circle CCTP ve CCTP-X (doğrudan köprü):</strong>
• USDC'yi 1:1 oranında, kayma olmadan taşır.
• <strong>EURC</strong>, <strong>wETH</strong> ve <strong>cirBTC</strong> de desteklenen EVM test ağları ile Arc Testnet arasında taşınabilir.
• <strong>Bridge</strong> sekmesini açın veya <code>/bridge</code> yazın.`,

  modules: `Arcis'te kullanabileceğiniz ana bölümler:

1. <strong>Swap:</strong>
Arc havuzlarında token takası yaparsınız. Kayma sınırını siz seçersiniz, gas USDC ile ödenir.

2. <strong>Pools ve af-USDC vault'u:</strong>
ERC-4626 vault'una USDC yatırırsınız. Getiri, protokolün ödediği USDC'dir; bu yüzden oranı değişir.

3. <strong>Bridge ve Gateway:</strong>
Circle Gateway ile ${testnetGateway.count} ağda USDC kullanır, CCTP ile EURC, cirBTC ve wETH taşırsınız.

4. <strong>x402 yapay zekâ servisleri:</strong>
Çağrı başına ödenen portföy, havuz fiyat farkı ve akış raporları.

5. <strong>Send:</strong>
Not ekleyebildiğiniz ve onayını izleyebildiğiniz transferler. Arc'ta gas USDC ile ödenir.`,

  askArco: `Ben <strong>Arco</strong>. Zincirdeki güncel verileri okuyabilir ve işlemleri bu pencerede sizin için hazırlayabilirim. İşlemi her zaman karttaki düğmeyle siz onaylarsınız.

<strong>Yapabildiklerim:</strong>

• <strong>İşlem hazırlama:</strong>
<em>"50 USDC'yi EURC'ye çevir"</em>, <em>"vault'a 100 USDC yatır"</em> veya <em>"0x... adresine 10 USDC gönder"</em> yazın. Bir mesaja en çok üç adım sığar, örneğin <em>"50 USDC'yi EURC'ye çevir ve 0x... adresine gönder"</em>: her adımın kendi kartı ve kendi onayı var.

• <strong>Kısa komutlar:</strong>
<code>/swap</code>, <code>/send</code>, <code>/vault</code>, <code>/add-lp</code>, <code>/remove-lp</code>, <code>/claim</code>, <code>/bridge</code>, <code>/strategy</code>, <code>/arbitrage</code>, <code>/session</code>, <code>/clear</code> ve <code>/help</code>.

• <strong>Analiz ve strateji:</strong>
<em>"Portföyümü analiz et"</em> veya <em>"arbitraj tara"</em> yazın.

• <strong>Ücretli raporlar (x402):</strong>
Önce fiyatı gösteririm; siz <strong>Buy report</strong> düğmesine basmadan ücret alınmaz.

• <strong>Ayarlar:</strong>
Kayma sınırını (%0,1 - %1,0) ve gas hızını bu pencerenin üstündeki ayarlar simgesinden değiştirebilirsiniz.`,

  usdcGas: `Arc'ta ağ ücreti ETH ile değil, USDC ile ödenir.

<strong>Bunun yararları:</strong>

1. <strong>Öngörülebilir maliyet:</strong>
Ücret dolar cinsinden sabite yakın kalır. Sıradan bir swap genellikle 0,005 USDC'nin altında tutar.

2. <strong>Tek token yeter:</strong>
Gas için ayrı bir token tutmazsınız. Aynı USDC bakiyesi swap, likidite ve gas için kullanılır.

3. <strong>Küçük ödemeler:</strong>
Yapay zekâ servisleri gibi küçük tutarlı ödemeler ek token gerektirmez.`,

  finality: `Birçok ağda işlemler açık bekleme alanında saniyelerce durur. Bu sırada botlar işleminizin önüne geçmeye çalışabilir.

<strong>Arc'ta durum:</strong>

• <strong>Daha kısa bekleme:</strong>
İşlemler 500 milisaniyeden kısa sürede kesinleşir; öne geçmek için kalan süre çok daha azdır.

• <strong>Özel aktarıcı yok:</strong>
Arcis özel bir relayer veya paketleme hattı işletmez; swap'lar sıradan Arc işlemi olarak gönderilir. Smart Trade & Execution Advisor havuz derinliğini ve fiyat etkisini ölçer; bilgi verir, işlemi korumaz.

• <strong>Fiyat:</strong>
Teklif, havuzun güncel rezervlerinden okunur. Fiyat yine de değişebilir; kayma sınırı bunun için vardır ve siz belirlersiniz.`,

  swapHow: `Arcis'te swap şöyle çalışır:

1. <strong>Token çiftini seçin:</strong>
Vereceğiniz token'ı (örneğin USDC) ve alacağınız token'ı (örneğin EURC veya cirBTC) seçin.

2. <strong>Teklifi görün:</strong>
Uygulama, o çiftin Arc havuzundaki güncel rezervlerden alacağınız tutarı hesaplar.

3. <strong>Onaylayın:</strong>
İşlemi bağlı cüzdanınızla imzalarsınız. Arc'ta kesinleşme bir saniyeden kısa sürer.

4. <strong>Gas:</strong>
Ağ ücreti (~0,005 USDC) USDC ile ödenir; ETH gerekmez.`,

  swapFees: `Arcis Testnet'te swap maliyeti:

• <strong>Likidite sağlayıcı (LP) ücreti:</strong>
USDC/EURC çiftinde %0,12; BTC çiftlerinde (USDC/cirBTC, EURC/cirBTC) %0,25; WETH çiftlerinde (USDC/WETH, EURC/WETH, cirBTC/WETH) %0,30.

• <strong>Ağ ücreti:</strong>
İşlem başına yaklaşık 0,005 USDC; USDC bakiyenizden düşer.

• <strong>Fiyat etkisi:</strong>
Tutar havuza göre büyüdükçe fiyat daha çok değişir. Onaydan önce karttaki en az alınacak tutara bakın.`,

  // One pool fills each Testnet pair (`resolveArcNativeRoute`), so no split is claimed here.
  splitRouting: `Arcis Testnet'te bir swap, o çiftin tek havuzundan geçer; tutar birden fazla havuza bölünmez.

<strong>Büyük bir işlemde kaymayı azaltmak için:</strong>

• <strong>Tutarı küçültün:</strong> Tutar havuzun rezervine göre ne kadar büyükse fiyat o kadar çok değişir. İşlemi birkaç parçaya bölebilirsiniz.

• <strong>Kayma sınırını ayarlayın:</strong> Fiyat sınırınızdan fazla değişirse işlem gerçekleşmez.

• <strong>Önce ölçün:</strong> Smart Trade & Execution Advisor (çağrı başına ${servicePriceLabel('arc-deep-liquidity-slippage-optimizer')}) havuz derinliğini ve fiyat etkisini gösterir.`,

  swapTokens: `Arc Testnet'te desteklenen varlıklar:

• <strong>USDC:</strong> Gas ücretinin de ödendiği ana token.

• <strong>EURC:</strong> Circle'ın euro karşılıklı stablecoin'i.

• <strong>WETH:</strong> USDC/WETH, EURC/WETH ve cirBTC/WETH havuzlarında.

• <strong>cirBTC:</strong> Circle Wrapped Bitcoin (Arc'ta WBTC yoktur).

• <strong>af-USDC:</strong> Arcis vault'unun pay token'ı. Swap edilmez; vault'ta USDC'ye çevrilir.`,

  slippage: `Kayma sınırını ayarlamak ve hızlı swap yapmak için:

1. <strong>Kayma sınırını seçin:</strong>
Bu pencerenin üstündeki <strong>ayarlar (dişli) simgesine</strong> basın ve <strong>%0,1</strong>, <strong>%0,5</strong> veya <strong>%1,0</strong> seçin. Gas hızını da (Standard, Fast, Turbo) buradan seçersiniz.

2. <strong>İşlemi yazın:</strong>
• <em>"25 USDC'yi EURC'ye çevir"</em>
• <em>"50 USDC ile EURC al"</em>

3. <strong>Kısa komut kullanın:</strong>
<code>/swap 50 USDC to EURC</code>

4. <strong>Kontrol edip onaylayın:</strong>
Kart, güncel teklifi ve kayma sınırınıza göre en az alacağınız tutarı gösterir. <strong>Confirm Swap</strong> düğmesine basmadan hiçbir şey gönderilmez.`,

  noRelayer: `EIP-3009, imzalı bir USDC transferini başkasının göndermesine izin veren bir standarttır. Arcis'in Testnet'te veya Mainnet'te etkin bir relayer'ı yok; bu yüzden swap'lar gas'sız değildir. Arc'ta ağ ücretini USDC ile ödersiniz ve cüzdanınız ücreti imzadan önce gösterir.`,

  vaultYield: `Arcis YieldVault (af-USDC), Arc Testnet'te çalışan bir ERC-4626 vault'udur.

<strong>Getiri nereden gelir?</strong>

• <strong>Vault'a ödenen USDC:</strong>
Vault sahibi vault'a USDC öder. Size ödeme yapmak için yeni token basılmaz.

• <strong>Nasıl kazanırsınız:</strong>
Her ödeme, her af-USDC payının USDC değerini yükseltir. Ödemeler arasında değer değişmez.

• <strong>Oran:</strong>
Sabit veya garantili bir oran yoktur. Ne kadar ödendiğine ve vault'taki USDC miktarına bağlıdır; bu yüzden yüzde vermiyorum. Pools sekmesindeki sayı bir tahmindir.`,

  yieldSource: `Arcis Testnet'te getiri bir ödül token'ıyla değil, havuzun kendi token'larıyla ödenir:

1. <strong>Vault (af-USDC):</strong>
Vault sahibi vault'a USDC öder; bu, her payın değerini yükseltir.

2. <strong>Likidite havuzları:</strong>
Likidite sağlayanlar, swap yapanların ödediği ücretlerden pay alır.

3. <strong>Zincirdeki kayıt:</strong>
Vault varlıkları ve toplam ödenen getiri blok gezgininde görülebilir. Geçmiş ödemeler gelecektekileri garanti etmez.`,

  vaultDeposit: `YieldVault'a USDC yatırmak için:

1. <strong>Pools sekmesini açın</strong> ya da bana <em>"vault'a 100 USDC yatır"</em> yazın.

2. <strong>Tutarı girin:</strong>
Yatırmak istediğiniz USDC miktarını yazın.

3. <strong>Onaylayıp yatırın:</strong>
Cüzdanınızda işlemi imzalayın.

4. <strong>af-USDC paylarınızı alın:</strong>
Protokol vault'a USDC ödedikçe payların değeri yükselir; oran sabit değildir.`,

  vaultShare: `af-USDC, Arcis vault'undaki payınızı gösteren token'dır:

• <strong>ERC-4626 standardı:</strong>
Vault'taki toplam USDC'nin size düşen kısmını temsil eder.

• <strong>Payın değeri:</strong>
Protokol vault'a getiri ödedikçe bir af-USDC'nin karşılığı olan USDC artar. Çekim sırasında vault'un kendi değeri okunur.

• <strong>Kilit süresi yok:</strong>
Paranız kilitlenmez. af-USDC'yi istediğiniz zaman ana para ve birikmiş getiriyle USDC'ye çevirebilirsiniz; çekim cezası yoktur.`,

  yieldCompare: `Arc Testnet'teki getiri seçenekleri:

• <strong>USDC Real-Yield Vault:</strong>
Yalnızca USDC yatırırsınız ve protokol vault'a USDC ödediğinde kazanırsınız. <strong>Geçici kayıp (impermanent loss) yoktur</strong>.

• <strong>USDC / EURC havuzu:</strong>
%0,12 swap ücretinden pay alırsınız. Euro dolara karşı çok değişmedikçe geçici kayıp düşüktür.

• <strong>cirBTC veya WETH içeren havuzlar:</strong>
%0,25 veya %0,30 swap ücretinden pay alırsınız. Bu fiyatlar daha çok oynadığı için geçici kayıp daha büyük olabilir.

<strong>Oranlar:</strong> Vault'a yapılan ödemelere ve işlem hacmine bağlıdır; bu yüzden yüzde vermiyorum. Pools sekmesindeki sayılar tahmindir.`,

  paidCalls: `x402, ücretli bir servisin yanıttan önce ödeme koşullarını (HTTP 402) bildirmesini sağlayan bir ödeme protokolüdür.

• <strong>Kim ödeyebilir:</strong> Tarayıcı cüzdanı veya Circle Wallet. Passkey cüzdanı ödemeyi kendisi imzalayamaz; yalnızca bakiyesi olan bir oturum cüzdanı üzerinden ödeyebilir.

• <strong>Ne gerekir:</strong> Circle Gateway'e önceden yatırılmış USDC. Uygulama sizin adınıza para yatırmaz veya çekmez.

• <strong>Onay:</strong> Her çağrı için açık imzanız gerekir. Circle Wallet, PIN veya biyometrik onay ister.

• <strong>Kapanış:</strong> Circle çağrıyı kabul eder ve ödemeleri sonradan toplu kapatır. Bu yüzden servis sağlayıcının kazancı, mutabakat tamamlanana kadar beklemede görünür.`,

  paidPricing: `x402 yapay zekâ servislerinin katalog fiyatları (Arc Testnet, çağrı başına):

1. <strong>Smart Trade & Execution Advisor:</strong> ${servicePriceLabel('arc-deep-liquidity-slippage-optimizer')} USDC — swap öncesi rota, havuz derinliği ve parça büyüklüğü.
2. <strong>Arc Pool Spread Scanner:</strong> ${servicePriceLabel(PAID_REPORT_SERVICE.arbitrage)} USDC — 6 Arc havuzunu piyasa fiyatlarıyla karşılaştırır.
3. <strong>Bridge & Gateway Cost Optimizer:</strong> ${servicePriceLabel('arc-gateway-fee-route-scout')} USDC — USDC, EURC, wETH ve cirBTC için Gateway, CCTP v2 ve CCTP-X ücretlerini karşılaştırır.
4. <strong>Full Portfolio & DeFi Health Auditor:</strong> ${servicePriceLabel(PAID_REPORT_SERVICE.portfolio)} USDC — cüzdan, vault payları, 6 LP havuzu, gas ve Gateway USDC'si.
5. <strong>Cross-Chain Gateway Flow Monitor:</strong> ${servicePriceLabel(PAID_REPORT_SERVICE['gateway-flow'])} USDC — Arc'taki Gateway USDC giriş ve çıkışları.

Bunlar katalog fiyatlarıdır, yapılmış çağrılar değildir. Ödeme için tarayıcı cüzdanı veya Circle Wallet, Arc Testnet ve önceden doldurulmuş bir Circle Gateway bakiyesi gerekir. Oturum cüzdanının Gateway bakiyesi yeterliyse ödemeyi o yapar; passkey cüzdanı yalnızca bu yolla ödeyebilir. Fiyatlara ${X402_PROTOCOL_FEE_LABEL} protokol ücreti dahildir. Uygulama kendiliğinden para yatırmaz.`,

  sellServices: `Geliştiriciler için x402 (Arc Testnet):

• <strong>Servis ekleme:</strong> Servis tanımını tarayıcı cüzdanı veya Circle Wallet ile imzalayıp kaydeder ve HTTP 402 ödeme isteği döndürürsünüz.

• <strong>Ödeme:</strong> Ücretli çağrılar Circle Gateway üzerinden, ücret kesilen servislerde protokol hazinesine ödenir. Resmî servislerde protokol ücreti ${X402_PROTOCOL_FEE_LABEL}'dir.

• <strong>Kazancınız:</strong> Net tutar mutabakattan sonra hesabınıza yazılır. EIP-712 çekim imzasıyla USDC olarak hazineden çekersiniz.`,

  chooseService: `Hangi x402 servisi işinize yarar? (Arc Testnet, 5 resmî servis)

• <strong>Swap öncesi rota ve fiyat etkisi:</strong> Smart Trade & Execution Advisor (çağrı başına ${servicePriceLabel('arc-deep-liquidity-slippage-optimizer')}).
• <strong>6 havuz ile piyasa arasındaki fiyat farkı:</strong> Arc Pool Spread Scanner (${servicePriceLabel(PAID_REPORT_SERVICE.arbitrage)}).
• <strong>Köprü öncesi ücret karşılaştırması:</strong> Bridge & Gateway Cost Optimizer (${servicePriceLabel('arc-gateway-fee-route-scout')}).
• <strong>Cüzdan, LP ve vault risk denetimi:</strong> Full Portfolio & DeFi Health Auditor (${servicePriceLabel(PAID_REPORT_SERVICE.portfolio)}).
• <strong>Arc'a USDC giriş ve çıkışları:</strong> Cross-Chain Gateway Flow Monitor (${servicePriceLabel(PAID_REPORT_SERVICE['gateway-flow'])}).

Ücretli çağrı için tarayıcı cüzdanı veya Circle Wallet ve dolu bir Circle Gateway bakiyesi gerekir. Servisleri AI Services sekmesinden açabilirsiniz.`,

  sendTokens: `Arc'ta token göndermek:

• <strong>Hız:</strong> İşlemler 500 milisaniyeden kısa sürede kesinleşir.

• <strong>Token'lar:</strong> <strong>USDC</strong>, <strong>EURC</strong>, <strong>WETH</strong> veya <strong>cirBTC</strong> gönderebilirsiniz.

• <strong>Gas (~0,005 $):</strong> USDC ile ödenir; ETH gerekmez.

• <strong>Not ekleme:</strong> Transferinize Arc Memo kontratıyla herkese açık bir not ekleyebilirsiniz (fatura, maaş, bahşiş gibi).

• <strong>Hız seçenekleri:</strong> Standard, Fast ve Turbo, gas'ın öncelik kısmını değiştirir. ${sendPlatformFeeTr()}

• <strong>Kişiler ve listeler:</strong> Bir kez <em>"0x... adresini Ahmet olarak kaydet"</em> yazın, sonra <em>"Ahmet'e 10 USDC gönder"</em> diyebilirsiniz. Adlar cüzdana göre tutulur; <em>"Kayıtlı adresleri sırala"</em> hepsini gösterir. Birden çok kişi için <em>"Ahmet ve Zeynep'e 5'er USDC gönder"</em> yazın; her transferi Send sekmesinde açıp imzalarsınız.

<em>"0x... adresine 10 USDC gönder"</em> yazın ve onaydan önce karttaki adresi kontrol edin.`,

  memos: `Arc Testnet'te işlem notları (memo):

• <strong>Not nedir?</strong>
Arc Memo kontratıyla transferinize eklenen, zincire yazılan bir nottur: fatura numarası veya referans gibi.

• <strong>Neden eklenir?</strong>
Transferin ne için yapıldığını kayda geçirir. Fatura, kira ve sipariş ödemelerinde işe yarar.

• <strong>Gönderen değişmez:</strong>
Alıcı, notla birlikte sizin gerçek cüzdan adresinizi görür.

Not herkese açıktır; özel bilgi yazmayın. Send sekmesinde hazır bir tür (Invoice, Payroll, Tip gibi) seçerek ekleyebilirsiniz.`,

  sendFees: `Arcis'te gönderim ücretleri:

• <strong>Platform ücreti:</strong> ${sendPlatformFeeTr()}

• <strong>Ağ ücreti:</strong> Arc'ta USDC ile ödenir ve genellikle bir sentin çok altındadır. Daha hızlı seçenek daha yüksek öncelik ücreti önerir.

• <strong>Diğer ağlar:</strong> Gas, o ağın kendi coin'iyle ödenir.

Kart ve cüzdanınız ücreti imzadan önce gösterir.`,

  sendGas: `Arc'ta göndermek için ETH gerekmez, ama gönderim gas'sız değildir.

• <strong>Arc'ta:</strong>
Ağ ücreti gönderen cüzdandan USDC ile ödenir; göndereceğiniz tutardan biraz fazla USDC bulundurun.

• <strong>Diğer ağlarda:</strong>
Gas o ağın kendi coin'iyle ödenir; örneğin Base'de ETH.

• <strong>Relayer yok:</strong>
Arcis'in Testnet'te veya Mainnet'te etkin bir relayer'ı yok; tarayıcı cüzdanı ve Circle Wallet gas'ı her zaman kendisi öder.

Onay kartı ve cüzdanınız ücreti imzadan önce gösterir.`,

  crossChainSend: `Circle Gateway ile başka bir ağa USDC göndermek:

• <strong>Önce yatırın:</strong>
Gateway bakiyenizdeki USDC'yi harcarsınız. ${GATEWAY_DEPOSIT_TIMING_TR}

• <strong>Desteklenen ağlar:</strong>
${testnetGateway.names}.

• <strong>Gerçek USDC:</strong>
Transferde sarılmış token kullanılmaz ve kayma olmaz.

• <strong>Nasıl yapılır:</strong>
1. <strong>Send</strong> sekmesini açın.
2. Gateway'i ve hedef ağı seçin (örneğin Base Sepolia).
3. Alıcı adresini ve USDC tutarını girin.
4. İmzalayın. Varış süresi hedef ağa bağlıdır.`,

  gatewayWhat: `Circle Gateway, farklı ağlardaki USDC'nizi tek bir bakiyede birleştirir:

• <strong>Tek bakiye:</strong>
Ethereum, Base, Arbitrum, Polygon ve Solana gibi ağlara yatırdığınız USDC tek bakiye olarak kullanılır.

• <strong>Yatırdıktan sonra hızlı:</strong>
Circle, bakiyenizden yapılan bir transferi bir saniyeden kısa sürede onaylayabilir; sonra hedef ağın onayı beklenir.

• <strong>İlk yatırma zaman alır:</strong>
${GATEWAY_DEPOSIT_TIMING_TR}`,

  inflows: `Arc'a gelen USDC şöyle izlenir:

• <strong>Gateway olayları:</strong>
Arcis, Arc'taki <code>AttestationUsed</code> ve <code>GatewayBurned</code> kontrat olaylarını okur.

• <strong>Net giriş:</strong>
Seçilen dönem için giriş, çıkış ve net tutar hesaplanır.

• <strong>Doğrulama:</strong>
Her transfer blok gezgininde kontrol edilebilir.

• <strong>Rapor:</strong>
<em>"Son 24 saatin gateway akış raporu"</em> yazın. Önce fiyatını gösteririm; siz onaylamadan ücret alınmaz.`,

  gatewayInstant: `Circle Gateway'de ağlar arası transfer şöyle çalışır:

1. <strong>Bir kez yatırın:</strong>
${GATEWAY_DEPOSIT_TIMING_TR}

2. <strong>Transferi imzalayın:</strong>
İmzanızdan sonra Circle, genellikle bir saniyeden kısa sürede bir onay (attestation) döndürür.

3. <strong>Hedef ağda USDC basılır:</strong>
Onay hedef ağa gönderilir ve alıcı orada gerçek USDC alır. Arc'ta bu bir saniyeden kısa sürer; diğer ağlar daha uzun sürebilir.

Sarılmış token kullanılmaz: iki tarafta da Circle USDC'si tutarsınız.`,

  gatewayDeposit: `Circle Gateway'e para yatırmak için:

1. <strong>Unified Balance sekmesini açın</strong> ve Deposit'i seçin.

2. <strong>Kaynak ağı seçin:</strong>
USDC'nizin bulunduğu ağ; örneğin Ethereum Sepolia veya Base Sepolia.

3. <strong>Tutarı girin:</strong>
Gateway bakiyenize eklemek istediğiniz USDC miktarını yazın.

4. <strong>Onaylayın:</strong>
İzni ve yatırmayı imzalayın, sonra bakiyenin görünmesini bekleyin. ${GATEWAY_DEPOSIT_TIMING_TR}`,

  gatewayChains: `Testnet'te Gateway bakiyeniz ${testnetGateway.count} ağda geçerlidir:

${testnetGateway.names}.

• <strong>Bir kez yatırın, her yerde kullanın:</strong>
Bu ağlardan birine yatırdığınız USDC'yi diğerlerinde harcayabilirsiniz.

• <strong>Süre:</strong>
${GATEWAY_DEPOSIT_TIMING_TR} Sonrasında transfer, hedef ağın onay süresi kadar sürer.

Bakiyenizi taşımak için Send veya Bridge sekmesini kullanın.`,

  security: `Arcis'te güvenlik ve saklama (Arc Testnet):

• <strong>Anahtarlarınız:</strong> Arcis cüzdanınızın anahtarlarını tutmaz. Bir işlem için cüzdanınızın imzası ya da sizin oluşturup para koyduğunuz oturum cüzdanının imzası gerekir.

• <strong>Kontratlar:</strong> Vault, ERC-4626 standardını izler. Kontrat sahibi yatırmayı ve swap'ı durdurabilir; ancak bu, vault'tan çekmeyi veya havuzdan likidite çıkarmayı engellemez.

• <strong>Denetim:</strong> ${NO_AUDIT_NOTE_TR} Bir standardı izlemek, denetlenmiş olmak demek değildir.

• <strong>Oturumlar:</strong> Oturum cüzdanının anahtarı bu tarayıcıda durur ve sınırlarını kontrat değil, uygulama denetler. Yalnızca kaybetmeyi göze alabileceğiniz kadar para koyun; iptal etmek için <code>/session</code> yazın.

• <strong>Ücretli çağrılar:</strong> Her birini siz onaylarsınız; imzaladığınız USDC ödemesini (EIP-3009 yetkisi) Circle Gateway kapatır.`,

  session: `Oturum ayarları (yalnızca Arc Testnet):

• <strong>Nedir:</strong> Oturum, bu tarayıcıda ayrı bir oturum cüzdanı oluşturur ve seçtiğiniz USDC'yi ona aktarır.

• <strong>Neyi imzalar:</strong> Karttaki onay düğmesine bastığınızda, bakiyesi yeterliyse işlemi cüzdan penceresi açmadan oturum cüzdanı imzalayıp gönderir. Yetmiyorsa kendi cüzdanınız imza ister.

• <strong>Sınırları:</strong> Toplam bütçe, işlem başına tutar, süre ve izin verilen işlemler imzadan önce bu uygulamada denetlenir. Bunları bir kontrat zorlamaz; kaybedebileceğiniz en fazla tutar, oturum cüzdanına koyduğunuz paradır.

• <strong>Ücretli yapay zekâ çağrıları:</strong> Rapor için yine <strong>Buy report</strong> düğmesine basmanız gerekir. Oturum cüzdanının Circle Gateway bakiyesi yeterliyse o öder; değilse tarayıcı cüzdanınız veya Circle Wallet öder. Passkey cüzdanı yalnızca para konmuş bir oturumla ödeyebilir.

• <strong>Bitirmek:</strong> Oturumu iptal etmek veya kalan USDC'yi cüzdanınıza geri almak için <code>/session</code> yazın.`,

  aps: `Gizlilik kilidi (APS) ayrıntıları ekranınızda gizler. İşleminizi şifrelemez.

• <strong>Neyi gizler:</strong> Bir gönderim, swap veya köprüyü kilitlerseniz tutarı ve ayrıntıları bu uygulamanın geçmişinde, makbuzlarında ve geçmiş dışa aktarımlarında maskelenir.

• <strong>Neyi gizlemez:</strong> İşlemin kendisi herkese açıktır. Adresleri, tutarı, token'ı ve varsa notu blok gezgininde herkes görebilir.

• <strong>Ne zaman kullanılır:</strong> Ekranınızı başkası görebiliyorsa.

Kilit açık olsa bile nota özel bilgi yazmayın.`,

  borrow: BORROW_TR,

  revenueShare: `Arcis 90/10 gelir paylaşımı:

• <strong>%90 protokol geliştiricilerine:</strong>
Protokol ücretlerinin (Send, Swap ve Bridge) çoğu, yol haritasını ve katkı verenleri desteklemek için Arcis hazinesine gider.

• <strong>%10 Arc ekosistemine:</strong>
Circle AppKit gelir paylaşım modeline göre sabit bir pay Arc ekosistemini destekler.

• <strong>Açık hazine:</strong>
Hazine adresi herkese açıktır; gelen ücretleri blok gezgininde görebilirsiniz.`,
}

const MAINNET_TR: Record<keyof typeof MAINNET_TOPIC_ANSWERS, string> = {
  whatIsArcis: `Arcis, Arc üzerinde çalışan ve anahtarlarınızı tutmayan bir DeFi uygulamasıdır. Şu anda <strong>Mainnet</strong> modundasınız; işlemler gerçek para kullanır.

<strong>Burada kullanabilecekleriniz:</strong>

• <strong>USDC ile gas:</strong> Arc'ta ağ ücreti USDC ile ödenir; ETH gerekmez.

• <strong>Swap:</strong> Birkaç rotanın teklifini karşılaştırır ve sonucu imzadan önce gösterir.

• <strong>Bridge ve Gateway:</strong> ${mainnetBridgeCount} EVM ağında doğrudan köprü ve Circle Gateway ile ${mainnetGateway.count} ağda tek USDC bakiyesi.

• <strong>Earn ve Borrow:</strong> Kendi sekmesinde Morpho, Veda ve Aave V4 piyasaları.

Arcis havuzları, af-USDC vault'u ve ücretli yapay zekâ servisleri yalnızca Testnet'tedir.`,

  gettingStarted: `Arc Mainnet'te gerçek para kullanılır. Arc'ta ETH gerekmez: ağ ücreti USDC ile ödenir.

1. <strong>Cüzdan bağlayın:</strong>
<strong>Connect Wallet</strong> düğmesine basın. Tarayıcı cüzdanı her yerde çalışır; Circle Wallet sunulduğu yerlerde çalışır. Passkey cüzdanları yalnızca Testnet içindir.

2. <strong>Arc Mainnet'e geçin:</strong>
Bir işlem gerektirdiğinde cüzdanınız ağ değiştirmenizi ister (Chain ID: <code>${getActiveArcChain('mainnet').id}</code>).

3. <strong>USDC getirin:</strong>
Mainnet'te faucet yoktur. Arc'taki adresinize USDC gönderin ya da başka bir ağdan <code>/bridge</code> ile taşıyın.

4. <strong>Küçük başlayın:</strong>
<code>/swap 5 USDC to EURC</code> deneyin; imzadan önce tutarı, ücreti ve ağı kontrol edin.`,

  bringUsdc: `USDC'yi Arc Mainnet'e getirmenin iki yolu var:

<strong>1. Bridge sekmesi (Circle CCTP):</strong>
• USDC'yi Arc ile Ethereum, Base ve Arbitrum gibi ${mainnetBridgeCount - 1} EVM ağı arasında taşır. Solana, Bridge sekmesinde yoktur.
• EURC, wETH ve cirBTC bazı rotalarda çalışır; sekme yalnızca desteklenenleri gösterir.
• Burada USDC transferi hazırlamak için <code>/bridge</code> yazın; diğerleri için örneğin <em>"Arc'tan Base'e 50 EURC köprüle"</em> yazın.

<strong>2. Circle Gateway (tek USDC bakiyesi):</strong>
• Solana dahil ${mainnetGateway.count} ağda çalışır.
• ${GATEWAY_DEPOSIT_TIMING_TR}

Kaynak ağın gas'ını o ağın kendi coin'iyle ödersiniz.`,

  modules: `Arcis'te Mainnet modunda kullanabilecekleriniz:

1. <strong>Swap:</strong> Rotaları karşılaştırır; kendi cüzdanınızda imzalanır.

2. <strong>Earn ve Borrow:</strong> Morpho, Veda ve Aave V4 piyasaları.

3. <strong>Bridge ve Gateway:</strong> ${mainnetBridgeCount} EVM ağında USDC ve ${mainnetGateway.count} ağda tek USDC bakiyesi.

4. <strong>Send:</strong> Arc'ta ve desteklenen diğer ağlarda transfer; Arc'ta not eklenebilir.

Arcis havuzları, af-USDC vault'u ve ücretli yapay zekâ servisleri yalnızca Testnet'tedir.`,

  askArco: `Ben <strong>Arco</strong>. Mainnet'te işlem hazırlayabilir ve canlı önizleme gösterebilirim; her işlemi siz imzalarsınız.

• <strong>İşlemler:</strong>
<em>"50 USDC'yi EURC'ye çevir"</em>, <em>"0x... adresine 10 USDC gönder"</em> veya <em>"Base'e 50 USDC köprüle"</em> yazın. Onaydan önce ayrıntıları kartta görürsünüz. Bir mesaja en çok üç adım sığar, örneğin <em>"50 USDC'yi EURC'ye çevir ve 0x... adresine gönder"</em>: her adımın kendi kartı ve kendi onayı var.

• <strong>Earn ve Borrow:</strong>
<code>/earn</code> ve <code>/borrow</code> önizleme gösterir. İşlemi Earn &amp; Borrow sekmesinde tamamlarsınız.

• <strong>Portföy:</strong>
Bakiyelerinizin ve pozisyonlarınızın ücretsiz özeti için <em>"Portföyümü analiz et"</em> yazın.

• <strong>Kısa komutlar:</strong>
<code>/strategy</code>, <code>/send</code>, <code>/swap</code>, <code>/bridge</code>, <code>/earn</code>, <code>/borrow</code>, <code>/clear</code> ve <code>/help</code>.

Oturumlar, af-USDC vault'u, havuz likiditesi ve ücretli raporlar yalnızca Testnet'tedir.`,

  swapHow: `Mainnet'te swap gerçek para kullanır ve kendi cüzdanınızda imzalanır.

1. <strong>Yazın veya Swap sekmesini açın:</strong> Örneğin <em>"Arc'ta 50 USDC'yi EURC'ye çevir"</em>.

2. <strong>Teklifi kontrol edin:</strong> Uygulama dış rotalardan canlı teklif okur. Mainnet swap'ları Arcis Testnet havuzlarını kullanmaz.

3. <strong>İmzalayın:</strong> Ask Arco'dan yapılan swap için tarayıcı cüzdanı gerekir. Önce token izni istenebilir.

4. <strong>Sonucu bekleyin:</strong> Swap, ancak ağ onayladıktan sonra tamamlanmış sayılır.

Gas, işlemi yaptığınız ağın coin'iyle ödenir: Arc'ta USDC, Base veya Ethereum'da ETH.`,

  swapFees: `Mainnet'te bir swap'ın maliyeti:

• <strong>Rota maliyeti:</strong> Havuz veya toplayıcı ücreti teklifin içindedir ve rotaya göre değişir.

• <strong>Ağ ücreti:</strong> Arc'ta USDC ile, diğer ağlarda o ağın coin'iyle ödenir. Cüzdanınız imzadan önce gösterir.

• <strong>Fiyat etkisi ve kayma:</strong> Büyük işlemler fiyatı daha çok değiştirir. En az alacağınız tutar kayma ayarınıza bağlıdır.

Bunlar her teklifte değiştiği için sabit bir oran vermiyorum.`,

  splitRouting: `Mainnet'te işlemin nasıl doldurulacağına dış rota karar verir; bazı rotalar işlemi birkaç havuza böler.

Bölmek büyük bir işlemin fiyat etkisini azaltabilir ama ortadan kaldırmaz. Swap sekmesinde alacağınız tutarı ve en az tutarı karşılaştırın; etki yüksekse daha küçük bir tutar deneyin.`,

  swapTokens: `Arc Mainnet'te <strong>USDC</strong>, <strong>EURC</strong>, <strong>WETH</strong> ve <strong>cirBTC</strong> swap edebilirsiniz. Arc'ta WBTC yoktur.

Base ve Ethereum gibi desteklenen diğer ağların Swap sekmesinde kendi token listeleri vardır. af-USDC bir Testnet token'ıdır; Mainnet'te yoktur.

Bir çift ancak bir rota canlı teklif verdiğinde çalışır.`,

  slippage: `<strong>Kayma sınırını ayarlayın:</strong>
Bu pencerenin üstündeki <strong>ayarlar (dişli) simgesine</strong> basın ve %0,1, %0,5 veya %1,0 seçin.

<strong>Sonra swap'ı yazın:</strong>
• <em>"Arc'ta 25 USDC'yi EURC'ye çevir"</em>
• <code>/swap 50 USDC to EURC</code>

Kart, teklifi ve en az alacağınız tutarı gösterir. Cüzdanınız imza ister; onay süresi ağa bağlıdır.`,

  vault: `Arcis vault'u (af-USDC) ve Arcis likidite havuzları yalnızca Arc Testnet'tedir.

<strong>Mainnet'te Earn &amp; Borrow sekmesini kullanın:</strong>

• <strong>Getiri nereden gelir:</strong> Arcis'in değil, Morpho, Veda ve Aave V4 protokollerinin işlettiği piyasalardan.

• <strong>Oranlar:</strong> Değişir. Güncel sayıyı Earn &amp; Borrow sekmesi ve önizleme kartı gösterir.

• <strong>Çekim:</strong> Koşullar vault'a ve içindeki kullanılabilir likiditeye bağlıdır.

• <strong>Nasıl başlanır:</strong> Önizleme için <code>/earn</code> yazın, sonra vault'u Earn &amp; Borrow sekmesinde açıp tarayıcı cüzdanınızla imzalayın.

Gerçek para kullanılır ve getiri garanti edilmez.`,

  paidServices: `Ücretli yapay zekâ servisleri (x402) yalnızca Arc Testnet'te çalışır; Mainnet modunda hiçbir şey satın alınamaz ve ücret alınmaz.

• <strong>Mainnet'te ücretsiz:</strong> Bağlı cüzdanınızın bakiye ve pozisyon özeti için <em>"Portföyümü analiz et"</em> yazın.

• <strong>Ücretli servis kullanmak için:</strong> Üst menüden Testnet'e geçin. Her rapor, siz <strong>Buy report</strong> düğmesine basmadan önce fiyatını gösterir.`,

  borrow: BORROW_TR,

  sendTokens: `Arc Mainnet'te gönderim gerçek para taşır ve geri alınamaz.

• <strong>Token'lar:</strong> Arc'ta USDC, EURC, WETH ve cirBTC.

• <strong>Gas:</strong> Arc'ta USDC ile, başka bir ağda o ağın kendi coin'iyle ödenir.

• <strong>Hız:</strong> Arc bir saniyeden kısa sürede onaylar. Diğer ağların süresi kendilerine bağlıdır.

• <strong>Not:</strong> Arc'taki bir transfere herkese açık bir not ekleyebilirsiniz. Circle Wallet transferi not taşıyamaz.

• <strong>Kişiler ve listeler:</strong> Bir kez <em>"0x... adresini Ahmet olarak kaydet"</em> yazın, sonra <em>"Ahmet'e 10 USDC gönder"</em> diyebilirsiniz. Adlar cüzdana göre tutulur; <em>"Kayıtlı adresleri sırala"</em> hepsini gösterir. Birden çok kişi için <em>"Ahmet ve Zeynep'e 5'er USDC gönder"</em> yazın; her transferi Send sekmesinde açıp imzalarsınız.

<em>"0x... adresine 10 USDC gönder"</em> yazın ve onaydan önce karttaki adresin tamamını kontrol edin.`,

  memos: `Memo, Arc Memo kontratıyla transferle birlikte zincire yazılan, herkese açık bir nottur; örneğin fatura numarası.

• Arc Mainnet ve Arc Testnet'te çalışır, diğer ağlarda çalışmaz.
• Circle Wallet transferi not taşıyamaz.
• Blok gezgininde herkes okuyabilir; özel bilgi yazmayın.

Send sekmesinde ekleyin ya da burada transfer isterken notu da yazın.`,

  sendFees: `Mainnet'te gönderim ücretleri:

• <strong>Platform ücreti:</strong> ${sendPlatformFeeTr()}

• <strong>Ağ ücreti:</strong> Arc'ta USDC ile, diğer ağlarda o ağın coin'iyle ödenir. Hız ayarı gas'ın öncelik kısmını değiştirir.

Güncel gas ücreti imzadan önce cüzdanınızda görünür.`,

  crossChainSend: `Mainnet'te başka bir ağa USDC göndermek için Circle Gateway bakiyenizi harcarsınız:

1. <strong>Unified Balance</strong> sekmesinde USDC yatırın. ${GATEWAY_DEPOSIT_TIMING_TR}
2. <strong>Send</strong> sekmesini açın, Gateway'i ve hedef ağı seçin.
3. Alıcıyı ve tutarı girip imzalayın.

Gateway ${mainnetGateway.count} ağı destekler: ${mainnetGateway.names}.`,

  gatewayDeposit: `Mainnet'te Circle Gateway'e para yatırmak için:

1. <strong>Unified Balance</strong> sekmesini açın ve Deposit'i seçin.
2. USDC'nizin bulunduğu ağı seçin; örneğin Ethereum veya Base.
3. Tutarı girin, izni ve yatırmayı imzalayın. Gas'ı o ağda ödersiniz.
4. Bakiyenin görünmesini bekleyin. ${GATEWAY_DEPOSIT_TIMING_TR}`,

  gatewayChains: `Mainnet Gateway bakiyeniz ${mainnetGateway.count} ağda çalışır:

${mainnetGateway.names}.

Birine yatırdığınız tutarı Send veya Bridge sekmesinden diğerlerinde harcayabilirsiniz. Bakiye yalnızca USDC tutar.`,

  inflows: `Circle Gateway üzerinden giren ve çıkan USDC'yi okuyan Cross-Chain Gateway Flow Monitor yalnızca Arc Testnet'te çalışır.

Mainnet'te bir transferi blok gezgininden arayabilirsiniz: ${getActiveArcChain('mainnet').blockExplorers?.default.url}`,

  security: `Arcis'te güvenlik ve saklama (Mainnet, gerçek para):

• <strong>Anahtarlarınız:</strong> Arcis cüzdanınızın anahtarlarını tutmaz. Her işlem kendi cüzdanınızın imzasını ister.

• <strong>Kullandığınız kontratlar:</strong> Swap, Earn ve Borrow; Morpho, Veda ve Aave V4 gibi başka protokollerin kontratlarına gider. Her birinin kendi riskleri vardır; o protokolün güvenlik sayfalarına bakın.

• <strong>Denetim:</strong> ${NO_AUDIT_NOTE_TR} Arcis vault'u ve havuzları yalnızca Testnet'tedir.

• <strong>İmzadan önce:</strong> Cüzdanınızda ağı, token'ı, tutarı ve adresi kontrol edin. Onaylanan bir işlem geri alınamaz.`,

  session: `Oturumlar yalnızca Testnet'tedir. Mainnet'te hiçbir oturum cüzdanı sizin yerinize imzalamaz veya ödemez: her işlem kendi cüzdanınızın imzasını ister.`,
}

/** The fixed answer to a topic, for the network in use and in the user's language. */
export function topicAnswer(topic: CopilotTopicId, mode: NetworkMode, language: CopilotLanguage = 'en'): string {
  const mainnetTopic = mode === 'mainnet' ? MAINNET_ANSWER_FOR_TOPIC[topic] : undefined
  if (mainnetTopic) return (language === 'tr' ? MAINNET_TR : MAINNET_TOPIC_ANSWERS)[mainnetTopic]
  return (language === 'tr' ? TESTNET_TR : TESTNET_TOPIC_ANSWERS)[topic]
}

export function networkDetailsAnswer(mode: NetworkMode, language: CopilotLanguage = 'en'): string {
  if (language !== 'tr') return arcNetworkDetails(mode)
  const chain = getActiveArcChain(mode)
  const name = mode === 'mainnet' ? 'Arc Mainnet' : chain.name
  return `${name} ağ bilgileri:

• <strong>Ağ adı:</strong> ${name}
• <strong>Chain ID:</strong> ${chain.id}
• <strong>RPC URL:</strong> ${publicArcRpcUrl(mode)}
• <strong>Gas token'ı:</strong> ${chain.nativeCurrency.name} (${chain.nativeCurrency.decimals} ondalık)
• <strong>Blok gezgini:</strong> ${chain.blockExplorers?.default.url}`
}
