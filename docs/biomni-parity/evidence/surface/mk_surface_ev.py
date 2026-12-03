# 生成 surface-model-20261118.json：把 12 份匿名采集汇总成可复算对照表
import json, os, hashlib

# 12 份 anon 采集 JSON 与本脚本同目录；换机器时可指向另一份采集副本。
# 旧版把采集机的 E:/biomni-dive-20261118/evidence 写死，除那台机器外一律跑不起来。
EV = os.environ.get('SURFACE_EVIDENCE_DIR') or os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(EV, 'surface-model-20261118.json')

# 归档截图在仓库内 _ui_capture/pages/。采集时那份在外部副本里，提交前做过脱敏，
# 字节数因此不同（69,727 B vs 采集时的 69,787 B），所以路径写仓库内的相对位置。
UI_CAPTURE = os.environ.get('UI_CAPTURE_DIR', '_ui_capture')

UP = [
    ('root',     'upstream-anon-root-20261118.json',              'biomni.phylo.bio/',   '产品域根（未登录→signin）'),
    ('home',     'upstream-anon-phylo.bio-20261118.json',         'phylo.bio/',          '公司站首页'),
    ('pricing',  'upstream-anon-phylo.bio_pricing-20261118.json', 'phylo.bio/pricing',   '公司站定价'),
    ('faq',      'upstream-anon-phylo.bio_faq-20261118.json',     'phylo.bio/faq',       '公司站 FAQ'),
    ('about',    'upstream-anon-phylo.bio_about-20261118.json',   'phylo.bio/about',     '公司站团队'),
    ('careers',  'upstream-anon-phylo.bio_careers-20261118.json', 'phylo.bio/careers',   '公司站招聘'),
    ('usecases', 'upstream-anon-phylo.bio_use-cases-20261118.json','phylo.bio/use-cases','公司站用例'),
    ('enterprise','upstream-anon-phylo.bio_enterprise-20261118.json','phylo.bio/enterprise','公司站企业'),
    ('terms',    'upstream-anon-phylo.bio_terms-20261118.json',   'phylo.bio/terms',     '公司站条款'),
    ('privacy',  'upstream-anon-phylo.bio_privacy-20261118.json', 'phylo.bio/privacy',   '公司站隐私'),
    ('trust',    'upstream-anon-trust-20261118.json',             'trust.phylo.bio/',    'SafeBase 第三方'),
]
OURS = [
    ('root',     'ours-anon-root-20261118.json',                  'bioagent.cloud/',     '根 = 登录页'),
    ('pricing',  'ours-anon-pricing-20261118.json',               'bioagent.cloud/pricing','定价'),
    ('faq',      'ours-anon-faq-20261118.json',                    'bioagent.cloud/faq',   'FAQ'),
    ('about',    'ours-anon-about-20261118.json',                  'bioagent.cloud/about', '→/docs/introduction'),
    ('careers',  'ours-anon-careers-20261118.json',                'bioagent.cloud/careers','404'),
    ('usecases', 'ours-anon-use-cases-20261118.json',              'bioagent.cloud/use-cases','404'),
    ('enterprise','ours-anon-enterprise-20261118.json',            'bioagent.cloud/enterprise','404'),
    ('research', 'ours-anon-research-20261118.json',               'bioagent.cloud/research','404'),
    ('blog',     'ours-anon-blog-20261118.json',                   'bioagent.cloud/blog',   '博客'),
    ('terms',    'ours-anon-terms-20261118.json',                  'bioagent.cloud/terms',  '条款'),
    ('privacy',  'ours-anon-privacy-20261118.json',                'bioagent.cloud/privacy','隐私'),
    ('trust',    'ours-anon-trust-20261118.json',                  'bioagent.cloud/trust',  '404'),
]

def load(fn):
    p = os.path.join(EV, fn)
    if not os.path.exists(p):
        return None
    d = json.load(open(p, encoding='utf-8'))
    raw = open(p, 'rb').read()
    d['_sha256'] = hashlib.sha256(raw).hexdigest()[:16]
    d['_bytes'] = len(raw)
    return d

def row(key, fn, label, note, side):
    d = load(fn)
    if d is None:
        return {'side': side, 'key': key, 'label': label, 'missing_evidence': fn}
    text = d.get('head', '')
    is404 = text.startswith('404') and 'could not be found' in text
    return {
        'side': side, 'key': key, 'label': label, 'note': note,
        'evidence': fn, 'bytes': d['_bytes'], 'sha256': d['_sha256'],
        'final_url': d.get('url', '')[:120],
        'title': d.get('title', ''),
        'chars': d.get('chars', 0),
        'controls': d.get('n', 0),
        'is_404': bool(is404),
    }

SUPP = [
    ('biomni',   'upstream-anon-phylo.bio_biomni-20261118.json',  'phylo.bio/biomni', '产品介绍（我方无对应页）'),
    ('blog',     'upstream-anon-phylo.bio_blog-20261118.json',    'phylo.bio/blog',   '博客'),
    ('docs',     'upstream-anon-docs.phylo.bio-20261118.json',    'docs.phylo.bio/',  '文档域（不存在）'),
]

up = [row(k, f, l, n, 'upstream') for k, f, l, n in UP]
ours = [row(k, f, l, n, 'ours') for k, f, l, n in OURS]

# 页面级对照（按 key 配对）
pair_keys = ['root', 'pricing', 'faq', 'about', 'careers', 'usecases', 'enterprise', 'terms', 'privacy', 'trust']
up_by = {r['key']: r for r in up if 'missing_evidence' not in r}
our_by = {r['key']: r for r in ours if 'missing_evidence' not in r}
pairs = []
for k in pair_keys:
    u, o = up_by.get(k), our_by.get(k)
    if not u or not o:
        pairs.append({'key': k, 'verdict': 'no_pair'})
        continue
    if k == 'trust':
        v = 'third_party'               # 上游 SafeBase 托管，不自研，判 n/a
    elif o['is_404'] and not u['is_404']:
        v = 'missing'
    elif u['is_404'] and not o['is_404']:
        v = 'ours_only'
    elif o['is_404'] and u['is_404']:
        v = 'both_404'
    elif k == 'root':
        v = 'structurally_aligned'      # 两边根都是登录页 / 上游根跳登录
    elif k == 'about' and '/docs/' in o['final_url']:
        v = 'semantic_mismatch'
    else:
        v = 'present'
    pairs.append({
        'key': k, 'verdict': v,
        'upstream': {'url': u['final_url'], 'chars': u['chars'], 'controls': u['controls']},
        'ours': {'url': o['final_url'], 'chars': o['chars'], 'controls': o['controls'],
                 'redirected': o['final_url'].rstrip('/') != f"https://{o['label']}"},
    })

counts = {}
for p in pairs:
    counts[p['verdict']] = counts.get(p['verdict'], 0) + 1

doc = {
    'schema': 'bioagent.surface-model/v1',
    'capturedAt': '2026-11-18',
    'method': 'CDP Target.createBrowserContext 隔离匿名 context，未登录态，同一抽取器',
    'tool': 'scripts/anon.mjs',
    'app_domain_route_scan': {
        'note': '登录态 fetch follow redirect；只有 3 个 200，16 个 404',
        'ok': ['/', '/login', '/new'],
        'not_found': ['/pricing','/signin','/signup','/terms','/privacy','/faq','/docs','/about',
                      '/changelog','/status','/security','/contact','/blog','/careers',
                      '/legal/terms','/legal/privacy'],
        'ok_count': 3, 'not_found_count': 16,
    },
    'upstream_anonymous_root': {
        'requested': 'https://biomni.phylo.bio/',
        'final_url': up_by['root']['final_url'][:80],
        'redirects_to_workos': True,
        'login_controls': 6,
        'login_text': '邮箱 / 使用电子邮件继续 / 使用 Google 继续 / 注册 / 服务条款 / 隐私政策',
    },
    'ours_anonymous_root': {
        'final_url': our_by['root']['final_url'],
        'is_login_page': True,
        'controls': our_by['root']['controls'],
        'text': '手机号 / 使用手机号继续 / 使用账号密码登录 / 注册 / 服务条款 / 隐私政策 / 联系我们 / ICP 备案',
    },
    'domains': [
        {'host': 'phylo.bio', 'role': '公司站（营销/法律/招聘/博客）', 'controls_home': up_by['home']['controls']},
        {'host': 'biomni.phylo.bio', 'role': '产品应用（未登录→signin）', 'controls_home': None},
        {'host': 'api.phylo.bio', 'role': 'API 基址', 'controls_home': None},
        {'host': 'signin.phylo.bio', 'role': 'WorkOS 托管登录', 'controls_home': 6},
        {'host': 'trust.phylo.bio', 'role': 'SafeBase 第三方 Trust Center', 'controls_home': up_by['trust']['controls']},
    ],
    'archive_pricing_page': {
        'file': f'{UI_CAPTURE}/pages/ui__pricing.html',
        'file_note': '仓库内脱敏副本；采集时的外部副本 69,787 B，此处 69,727 B',
        'bytes': 69787,
        'title': 'Phylo - AI Agents for Biomedical Research Pricing | Phylo',
        'og_url': 'https://phylo.bio',
        'domain': 'phylo.bio',
        'ledger_reference_has_domain': False,
        'nav_in_27_rows': 22,
        'pricing_specific_in_27_rows': 5,
    },
    'fail9_reclass': {
        'missing': ['Careers', 'Enterprise', 'Team'],
        'n_a': ['LinkedIn', 'Slack', 'X', 'Trust Center'],
        'present_form_diff': ['Company', 'Open menu'],
        'sum': 9,
    },
    'supplementary': [
        {**row(k, f, l, n, 'upstream'),
         'exists': not (load(f) or {}).get('url', '').startswith('chrome-error')}
        for k, f, l, n in SUPP
    ],
    'upstream_rows': up,
    'ours_rows': ours,
    'pairs': pairs,
    'counts': counts,
    'closes': {
        'pairs_total': len(pairs),
        'counts_sum': sum(counts.values()),
        'fail9_sum': 3 + 4 + 2,
    },
}
json.dump(doc, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('wrote', OUT, os.path.getsize(OUT), 'B')
print('pairs', len(pairs), 'counts', counts)
