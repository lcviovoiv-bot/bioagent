export type ProviderResult = {provider: "wechat" | "alipay"; operation: "query"; orderId: string; appId?: string; merchantId?: string; state: string; amountFen?: number; currency?: string; transactionId?: string};
export type CloseResult = {provider: "wechat" | "alipay"; operation: "close"; orderId: string; result: string};
type Adapter = {query(id: string): Promise<ProviderResult>; close(id: string): Promise<CloseResult>};
export function createWechatAdapter(config: {mchId: string; appId: string; merchantSerial: string; privateKey: string; trustedKeys: Record<string,string>; responseKeyId?: string; timeoutMs?: number}, transport?: typeof fetch, now?: () => number): Adapter;
export function createAlipayAdapter(config: {appId: string; privateKey: string; alipayPublicKey: string; timeoutMs?: number}, transport?: typeof fetch, now?: () => number): Adapter;
