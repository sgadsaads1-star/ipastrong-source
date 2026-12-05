#!/usr/bin/env python3
"""gh وهمي للاختبار: الريليسات مجلدات داخل FAKE_GH_DIR."""
import json, os, shutil, sys, zlib
hash = lambda s: zlib.crc32(s.encode())
D = os.environ['FAKE_GH_DIR']
a = sys.argv[1:]
rel = lambda t: os.path.join(D, t)
if a[:2] == ['release', 'create']:
    os.makedirs(rel(a[2]), exist_ok=True)
elif a[:2] == ['release', 'upload']:
    shutil.copy(a[3], rel(a[2]))
elif a[:2] == ['release', 'delete-asset']:
    p = os.path.join(rel(a[2]), a[3]); os.path.exists(p) and os.remove(p)
elif a[0] == 'api' and a[1] == '-X':
    aid = a[3].rsplit('/', 1)[1]
    for t in os.listdir(D):
        for n in os.listdir(rel(t)):
            if str(abs(hash(t + n)) % 10**9) == aid: os.remove(os.path.join(rel(t), n))
elif a[0] == 'api' and '/releases/tags/' in a[1]:
    t = a[1].rsplit('/', 1)[1]
    if not os.path.isdir(rel(t)):
        print('{"message":"Not Found","status":"404"}'); sys.stderr.write('gh: Not Found (HTTP 404)\n'); sys.exit(1)
    print(t)
elif a[0] == 'api' and '/assets' in a[1]:
    t = a[1].split('/releases/')[1].split('/')[0]
    page = int(a[1].split('page=')[-1])
    names = sorted(os.listdir(rel(t)))[(page - 1) * 100:page * 100]
    print(json.dumps([{'name': n, 'id': int(abs(hash(t + n)) % 10**9)} for n in names]))
else:
    sys.exit('unsupported: ' + ' '.join(a))
