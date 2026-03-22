from prestotest import login, medias, events, env
import sys

tok = login(env()['PRESTO_EMAIL'], env()['PRESTO_PASS'])
if sys.argv[-1] == 'token': print(tok); exit()
meds = medias(tok)
evs = events(tok, meds[0])