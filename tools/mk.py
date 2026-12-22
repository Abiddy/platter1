# Helper for writing seed/restaurants/<slug>.json files from compact lists.
import json, os, sys
OUT = os.path.join(os.path.dirname(__file__), '..', 'seed', 'restaurants')
def it(n, p, k, c=None, **kw):
    d = {'n': n, 'p': p, 'k': k}
    if c: d['c'] = c if isinstance(c, list) else [c]
    d.update(kw); return d
def M(n, p, c=None, **kw): return it(n, p, 'main', c, **kw)
def S(n, p, c=None, **kw): return it(n, p, 'side', c, **kw)
def D(n, p, **kw): return it(n, p, 'dessert', None, **kw)
def B(n, p, **kw): return it(n, p, 'drink', None, **kw)
def save(slug, name, addr, city, lat, lng, cuisine, src, cravings, items, website='', doordash='', **kw):
    note = {"toast": "Prices from the restaurant's own Toast ordering page.",
            "dd": "Prices from the restaurant's own online ordering page.",
            "old": "Prices from an older online menu and may have changed."}[src]
    d = dict(slug=slug, name=name, addr=addr, city=city, lat=lat, lng=lng, website=website, doordash=doordash,
             cuisine=cuisine, priceNote=note, v=1,
             cravings=[{'id': a, 'label': b, 'emoji': e} for a, b, e in cravings], items=items, **kw)
    json.dump(d, open(os.path.join(OUT, slug + '.json'), 'w'), indent=1, ensure_ascii=False)
