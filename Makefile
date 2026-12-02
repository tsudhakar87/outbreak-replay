.PHONY: demo test rebuild verify-queries

demo:
	npm install
	npm run dev

test:
	npx tsc --noEmit
	npx vitest run
	npm run build

rebuild:
	python3 python/simulate.py --clear
	python3 python/benchmark.py
	python3 python/export_json.py

verify-queries:
	python3 -c 'import relate, pathlib; db = relate.connect("data/ward.rl"); q = lambda p: "\n".join(l for l in pathlib.Path(p).read_text().splitlines() if not l.strip().startswith("//")).strip(); assert len(list(db.execute(q("queries/policy_shootout.cypher")))) == 3; assert len(list(db.execute(q("queries/scan.cypher"), {"outbreak_id":"ob-1","person_id":1114}))) == 1; assert len(list(db.execute(q("queries/backward_trace_step.cypher"), {"frontier":[{"id":1260,"t":332700,"case_id":1260}],"windowStart":289500,"excluded":[1260]}))) >= 1; assert len(list(db.execute(q("queries/forward_exposure_step.cypher"), {"frontier":[{"id":1320,"t":176000}],"until":183600,"excluded":[1320]}))) >= 1; db.close(); print("All named Relate queries verified!")'
