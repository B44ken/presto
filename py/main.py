import json, sys, presto

auth = sys.argv[1:] if len(sys.argv) >= 3 else [None, None]

if auth[0]:
    ref = presto.make_refresh(auth[0], auth[1])
    presto.save_refresh(ref)
tok = presto.make_token(presto.read_refresh())
meds = presto.medias(tok)
evs = presto.events(tok, meds[0])
print(json.dumps(evs, indent=2))
