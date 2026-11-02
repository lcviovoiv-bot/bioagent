import hashlib, importlib.util, pathlib, stat, unittest
from unittest.mock import patch
source=pathlib.Path(__file__).resolve().parents[1]/'scripts'/'payment-next-isolated.py'
spec=importlib.util.spec_from_file_location('payment_next_isolated',source); module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
probe_source=source.with_name('payment-isolation-probe.py');probe_spec=importlib.util.spec_from_file_location('payment_isolation_probe',probe_source);probe=importlib.util.module_from_spec(probe_spec);probe_spec.loader.exec_module(probe)

def nft_fixture():
    name='codex_payment_it'; items=[{'table':{'family':'inet','name':name}}]
    for chain in ('input','output','forward'): items.append({'chain':{'family':'inet','table':name,'name':chain,'hook':chain,'type':'filter','policy':'drop','prio':-300}})
    for chain,key in [('input','iifname'),('output','oifname')]: items.append({'rule':{'family':'inet','table':name,'chain':chain,'expr':[{'match':{'op':'==','left':{'meta':{'key':key}},'right':'lo'}},{'accept':None}]}})
    return {'nftables':items}

class OfflineGuards(unittest.TestCase):
    def test_checkout_status_rejects_untracked_and_unexpected_ignored(self):
        module.verify_status(b'!! node_modules/\0!! .next/\0')
        for raw in (b'?? shadow.js\0',b'!! .env.local\0',b' M app.ts\0',b'!! private/\0'): self.assertRaises(RuntimeError,module.verify_status,raw)
    def test_firewall_rejects_extra_rule_nonloopback_and_accept_policy(self):
        fixture=nft_fixture();module.verify_nft(fixture)
        x=nft_fixture();x['nftables'].append(x['nftables'][-1]);self.assertRaises(RuntimeError,module.verify_nft,x)
        x=nft_fixture();x['nftables'][-1]['rule']['expr'][0]['match']['right']='eth0';self.assertRaises(RuntimeError,module.verify_nft,x)
        x=nft_fixture();x['nftables'][1]['chain']['policy']='accept';self.assertRaises(RuntimeError,module.verify_nft,x)
        x=nft_fixture();x['nftables'][2]['chain']['prio']=0;self.assertRaises(RuntimeError,module.verify_nft,x)
    def test_exact_manifest_and_no_extra_fields(self):
        expected={'revision':'r','buildSha256':'a'};module.verify_expected(expected,dict(expected))
        self.assertRaises(RuntimeError,module.verify_expected,expected,{'revision':'r','buildSha256':'b'})
        self.assertRaises(RuntimeError,module.verify_expected,expected,{**expected,'extra':'x'})
    def test_tracked_blob_is_compared_with_revision_bytes(self):
        path=pathlib.Path(__file__).resolve(); data=path.read_bytes(); digest=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest().encode()
        mode=b'100755' if path.stat().st_mode&stat.S_IXUSR else b'100644'
        prefix=mode+b' blob '; suffix=b'\t'+path.name.encode()+b'\0'
        module.verify_tracked_tree(path.parent,prefix+digest+suffix)
        self.assertRaises(RuntimeError,module.verify_tracked_tree,path.parent,prefix+b'0'*40+suffix)
    def test_environment_does_not_inherit_proxy_node_options_or_real_identities(self):
        src={'BIOGENIUS_CONTROL_SERVICE_TOKEN':'test','WECHAT_PAY_APPID':'it_app','WECHAT_PAY_MCHID':'it_merchant','WECHAT_PAY_SERIAL':'it_serial','WECHAT_PAY_PRIVATE_KEY':'synthetic','WECHAT_PAY_APIV3_KEY':'x'*32,'WECHAT_PAY_PLATFORM_SERIAL':'IT_serial','WECHAT_PAY_PUBLIC_KEY':'synthetic','NODE_OPTIONS':'--require=evil','HTTP_PROXY':'http://evil','ALIPAY_PRIVATE_KEY':'real-secret'}
        env=module.next_environment(src,pathlib.Path('/fixture'),pathlib.Path('/fixture/payment_it.sqlite'),18080)
        self.assertNotIn('NODE_OPTIONS',env);self.assertNotIn('HTTP_PROXY',env);self.assertNotIn('ALIPAY_PRIVATE_KEY',env)
        self.assertEqual(env['BIOGENIUS_CONTROL_URL'],'http://127.0.0.1:18080');self.assertEqual(env['BIOAGENT_PAYMENT_RECONCILIATION_V1'],'0')
        src['WECHAT_PAY_MCHID']='realmerchant';self.assertRaises(RuntimeError,module.next_environment,src,pathlib.Path('/fixture'),pathlib.Path('/fixture/payment_it.sqlite'),18080)
    def test_namespace_filter_policy_is_present(self):
        src=source.read_text(encoding='utf8')
        for word in ("'--pid'","'--kill-child=KILL'","'--net'","'--mount-proc'","'unshare'","'setns'","'io_uring_setup'",'die_with_parent'): self.assertIn(word,src)
        self.assertIn('policy drop',module.firewall_rules());self.assertIn('oifname "lo" accept',module.firewall_rules())
    def test_listener_requires_one_ipv4_loopback_socket(self):
        with patch.object(module,'listening_sockets',return_value=[('/proc/net/tcp','0100007F','123')]):self.assertEqual(module.listener_inode(8080),'123')
        for sockets in ([],[('/proc/net/tcp','00000000','1')],[('/proc/net/tcp6','0000','1')],[('/proc/net/tcp','0100007F','1'),('/proc/net/tcp','0100007F','2')]):
            with patch.object(module,'listening_sockets',return_value=sockets):self.assertRaises(RuntimeError,module.listener_inode,8080)
    def test_native_arch_must_match_only_supported_audit_token(self):
        self.assertEqual(module.verified_native_arch('x86_64',0xc000003e),0xc000003e)
        self.assertEqual(module.verified_native_arch('aarch64',0xc00000b7),0xc00000b7)
        for machine,token in [('aarch64',0xc000003e),('x86_64',0xc00000b7),('armv7l',0x40000028),('riscv64',0xc00000f3)]:self.assertRaises(RuntimeError,module.verified_native_arch,machine,token)
    def test_unix_family_filter_matches_low_32_bits(self):
        arg,op,mask,value=module.unix_family_rule();self.assertEqual((arg,op),(0,7))
        for family in (1,0x100000001,0xffffffff00000001):self.assertEqual(family&mask,value)
        self.assertNotEqual(2&mask,value)
    def test_probe_refuses_same_network_namespace_before_nft(self):
        fake=type('FakeStat',(),{'st_ino':123})()
        with patch.object(probe.os,'getpid',return_value=1),patch.object(probe.os,'fstat',return_value=fake),patch.object(probe.os,'stat',return_value=fake),patch.object(probe.subprocess,'run') as run:
            self.assertRaises(RuntimeError,probe.inner,3);run.assert_not_called()
        with patch.object(probe.os,'getpid',return_value=2),patch.object(probe.subprocess,'run') as run:
            self.assertRaises(RuntimeError,probe.inner,3);run.assert_not_called()

if __name__=='__main__':unittest.main()
