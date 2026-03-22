#!/usr/bin/env python3
import base64, json, re, uuid, requests
from bs4 import BeautifulSoup

env = lambda: dict(l.strip().split('=', 1) for l in open('.env'))
headers = lambda tok: {'Authorization': f'Bearer {tok}', 'DeviceID': uuid.uuid4().hex, 'Ocp-Apim-Subscription-Key': '4464e49440d644d2962d6796ec93571a', 'ClientId': 'PrestoMobileAppResourceOwnerClient', 'MediaType': 'CRDNC', 'Ocp-Apim-Trace': 'false', 'ChannelType': 'SELF_MOBILE_APP', 'Content-Type': 'application/json'}
parse_form = lambda html: {i['name']: i.get('value', '') for i in BeautifulSoup(html, 'html.parser').find('form').find_all('input') if i.get('name')}
decode_jwt = lambda tok: json.loads(base64.urlsafe_b64decode(tok.split('.')[1] + '=' * (-len(tok.split('.')[1]) % 4)))

def login(email, password):
    s = requests.Session()
    s.headers.update({'User-Agent': 'Mozilla/5.0'})

    resp = s.get('https://prestocardprodb2c.b2clogin.com/b2cprestocard.net/b2c_1a_cws_signinup/oauth2/v2.0/authorize?client_id=c76de212-35a6-4fca-b10d-fed07c5ba879&redirect_uri=https%3A%2F%2Fwww.prestocard.ca&response_type=code%20id_token&scope=openid%20https%3A%2F%2Fb2cprestocard.net%2FPFM%2Fapi%2Fmedia%20https%3A%2F%2Fb2cprestocard.net%2FPFM%2Fapi%2Faccount&state=abc&response_mode=form_post')
    resp.raise_for_status()

    settings = json.loads(re.search(r'var SETTINGS =\s*(\{.*?\});', resp.text, re.S).group(1))
    tx, policy, csrf = settings['transId'], settings['hosts']['policy'], settings['csrf']

    check = s.post(f'https://prestocardprodb2c.b2clogin.com/b2cprestocard.net/{policy}/SelfAsserted?tx={tx}&p={policy}', headers={'Accept': 'application/json, text/javascript, */*; q=0.01', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-CSRF-TOKEN': csrf, 'X-Requested-With': 'XMLHttpRequest'}, data={'request_type': 'RESPONSE', 'signInName': email, 'password': password})
    check.raise_for_status()
    if check.json().get('status') != '200': raise SystemExit('wrong email or password')

    confirmed = s.get(f'https://prestocardprodb2c.b2clogin.com/b2cprestocard.net/{policy}/api/CombinedSigninAndSignup/confirmed?rememberMe=true&csrf_token={csrf}&tx={tx}&p={policy}')
    confirmed.raise_for_status()
    return parse_form(confirmed.text)['id_token']

def events(tok, media):
    r = requests.post('https://atscustomerciam.prestoprod.net/v3/media/getEvents', headers=headers(tok), json={'mediaInput': {'dpan': media['dpan'], 'fpan': media['fpan'], 'versionNbr': '0', 'mediaType': 'CRDNC'}, 'recordsReturned': '50', 'endTime': '2040-01-01T00:00:00Z', 'startTime': '1900-01-22T15:38:33.79Z', 'actionItemType': []})
    r.raise_for_status()
    return [{'time': e['tapTime'], 'amt': e['tripPrice'] / 100, 'balance': e['newEpurseBalance'] / 100} for e in r.json()['events'] if e['discriminator'] == 'Usage']

def medias(tok):
    dpans = [json.loads(b)['mediaId'] for b in decode_jwt(tok)['medias']]
    r = requests.post('https://atscustomerciam.prestoprod.net/v3/media/get', headers=headers(tok), json={'language': 'EN_CA', 'mediaInputs': [{'dpan': d, 'mediaType': 'CRDNC'} for d in dpans]})
    r.raise_for_status()
    return [m['mediaInfo'] for m in r.json()['mediaList']]