#!/usr/bin/env python3
import base64, hashlib, json, os, re, time, uuid, requests
from pathlib import Path
from urllib.parse import parse_qs, urlparse

base_url = 'https://prestocardprodb2c.b2clogin.com/b2cprestocard.net'
policy = 'B2C_1A_MOBILE_SIGNINUP'
client_id = '50884dae-ae77-4a34-b823-78a994245f8d'
redirect_uri = 'msauth://com.metrolinx.presto.android.consumerapp/uM0KHYczyyjCulP7q1d83n4icUM%3D'
api_scope = ' '.join([
    'https://b2cprestocard.net/PFM/api/security',
    'https://b2cprestocard.net/PFM/api/sales',
    'https://b2cprestocard.net/PFM/api/Product',
    'https://b2cprestocard.net/PFM/api/media',
    'https://b2cprestocard.net/PFM/api/info',
    'https://b2cprestocard.net/PFM/api/customer',
    'https://b2cprestocard.net/PFM/api/account',
    'https://b2cprestocard.net/PFM/api/nfc',
    'https://b2cprestocard.net/PFM/api/PNS',
])
scope = f'openid offline_access {api_scope}'
authorize_url = f'{base_url}/{policy}/oauth2/v2.0/authorize'
token_url = f'{base_url}/{policy}/oauth2/v2.0/token'
token_path = 'data.json'

env = lambda: dict(l.strip().split('=', 1) for l in open('.env'))
headers = lambda tok: {'Authorization': f'Bearer {tok}', 'DeviceID': uuid.uuid4().hex, 'Ocp-Apim-Subscription-Key': '4464e49440d644d2962d6796ec93571a', 'ClientId': 'PrestoMobileAppResourceOwnerClient', 'MediaType': 'CRDNC', 'Ocp-Apim-Trace': 'false', 'ChannelType': 'SELF_MOBILE_APP', 'Content-Type': 'application/json'}
decode_jwt = lambda tok: json.loads(base64.urlsafe_b64decode(tok.split('.')[1] + '=' * (-len(tok.split('.')[1]) % 4)))
read_refresh = lambda path=token_path: json.loads(Path(path).read_text()) if Path(path).exists() else None
token_live = lambda tokens: tokens.get('access_token') and decode_jwt(tokens['access_token'])['exp'] > time.time() + 60
pkce = lambda: ((v := base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip('=')), base64.urlsafe_b64encode(hashlib.sha256(v.encode()).digest()).decode().rstrip('='))

def save_refresh(tokens, path=token_path):
    Path(path).write_text(json.dumps(tokens))
    return tokens

def authorize(email=None, passwd=None):
    verifier, challenge = pkce()
    s = requests.Session()
    s.headers.update({'User-Agent': 'Mozilla/5.0'})

    resp = s.get(authorize_url, params={'client_id': client_id, 'redirect_uri': redirect_uri, 'response_type': 'code', 'scope': scope, 'state': 'abc', 'code_challenge': challenge, 'code_challenge_method': 'S256'})
    resp.raise_for_status()

    settings = json.loads(re.search(r'var SETTINGS =\s*(\{.*?\});', resp.text, re.S).group(1))
    tx, page_policy, csrf = settings['transId'], settings['hosts']['policy'], settings['csrf']
    check = s.post(f'{base_url}/{page_policy}/SelfAsserted?tx={tx}&p={page_policy}', headers={'Accept': 'application/json, text/javascript, */*; q=0.01', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-CSRF-TOKEN': csrf, 'X-Requested-With': 'XMLHttpRequest'}, data={'request_type': 'RESPONSE', 'signInName': email, 'password': passwd})
    check.raise_for_status()
    if check.json().get('status') != '200': raise SystemExit(check.json().get('message', 'wrong email/passwd'))

    confirmed = s.get(f'{base_url}/{page_policy}/api/CombinedSigninAndSignup/confirmed?rememberMe=true&csrf_token={csrf}&tx={tx}&p={page_policy}', allow_redirects=False)
    confirmed.raise_for_status()
    code = parse_qs(urlparse(confirmed.headers['location']).query)['code'][0]
    return {'code': code, 'code_verifier': verifier}

def exchange_code(code, code_verifier):
    r = requests.post(token_url, data={'grant_type': 'authorization_code', 'client_id': client_id, 'code': code, 'code_verifier': code_verifier, 'redirect_uri': redirect_uri, 'scope': scope})
    r.raise_for_status()
    return r.json()

def make_refresh(email=None, passwd=None):
    grant = authorize(email, passwd)
    return exchange_code(grant['code'], grant['code_verifier'])

def refresh_tokens(refresh_token):
    r = requests.post(token_url, data={'grant_type': 'refresh_token', 'client_id': client_id, 'refresh_token': refresh_token, 'scope': scope})
    r.raise_for_status()
    return r.json()

def make_token(tokens=None, path=token_path):
    tokens = tokens or read_refresh(path)
    if tokens and token_live(tokens):
        return tokens['access_token']

    tokens = refresh_tokens(tokens['refresh_token']) if tokens and tokens.get('refresh_token') else make_refresh()
    return save_refresh(tokens, path)['access_token']

def medias(tok):
    dpans = [json.loads(b)['mediaId'] for b in decode_jwt(tok)['medias']]
    r = requests.post('https://atscustomerciam.prestoprod.net/v3/media/get', headers=headers(tok), json={'language': 'EN_CA', 'mediaInputs': [{'dpan': d, 'mediaType': 'CRDNC'} for d in dpans]})
    r.raise_for_status()
    return [m['mediaInfo'] for m in r.json()['mediaList']]

def events(tok, media):
    r = requests.post('https://atscustomerciam.prestoprod.net/v3/media/getEvents', headers=headers(tok), json={'mediaInput': {'dpan': media['dpan'], 'fpan': media['fpan'], 'versionNbr': '0', 'mediaType': 'CRDNC'}, 'recordsReturned': '50', 'endTime': '2040-01-01T00:00:00Z', 'startTime': '1900-01-22T15:38:33.79Z', 'actionItemType': []})
    r.raise_for_status()
    return [{'time': e['tapTime'], 'amt': e['tripPrice'] / 100, 'balance': e['newEpurseBalance'] / 100} for e in r.json()['events'] if e['discriminator'] == 'Usage']
