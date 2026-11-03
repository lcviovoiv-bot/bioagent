import {test} from 'node:test';
import assert from 'node:assert/strict';
import {providerState} from '../src/lib/payments/provider-states.ts';
test('only provider-specific explicitly supported outcomes are classified',()=>{
 for(const [provider,state,want] of [['wechat','SUCCESS','paid'],['wechat','NOTPAY','unpaid'],['wechat','CLOSED','closed'],['wechat','REFUND','unknown'],['wechat','TRADE_SUCCESS','unknown'],['alipay','TRADE_CLOSED','unknown'],['alipay','TRADE_SUCCESS','paid'],['alipay','TRADE_FINISHED','paid'],['alipay','WAIT_BUYER_PAY','unpaid'],['alipay','CLOSED','unknown'],['other','SUCCESS','unknown']]) assert.equal(providerState(provider,state),want);
});
