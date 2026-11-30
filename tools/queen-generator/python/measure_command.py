"""Measure one serial stage, including descendants. RSS is not GPU allocation.

ps sampling sums RSS (shared pages may be counted twice). getrusage is the
OS-reported maximum resident set of a child, not the sum of a process tree.
On macOS ru_maxrss is bytes. Neither is a claim of total unified GPU memory.
"""
import json,os,resource,subprocess,sys,time
from pathlib import Path
output=Path(sys.argv[1]);started=time.monotonic();peak=0;samples=0
child=subprocess.Popen(sys.argv[2:])
while child.poll() is None:
 rows=subprocess.check_output(['/bin/ps','-axo','pid=,ppid=,rss='],text=True)
 table=[tuple(map(int,row.split())) for row in rows.splitlines() if row.strip()]
 descendants={child.pid}
 while True:
  more={pid for pid,ppid,rss in table if ppid in descendants}
  if more<=descendants:break
  descendants|=more
 peak=max(peak,sum(rss*1024 for pid,ppid,rss in table if pid in descendants));samples+=1
 try:child.wait(timeout=.25)
 except subprocess.TimeoutExpired:pass
usage=resource.getrusage(resource.RUSAGE_CHILDREN)
output.write_text(json.dumps(dict(wallSeconds=time.monotonic()-started,userCpuSeconds=usage.ru_utime,systemCpuSeconds=usage.ru_stime,peakChildRssBytes=usage.ru_maxrss*(1 if sys.platform=='darwin' else 1024),peakProcessTreeRssBytes=peak,rssSamples=samples,sampleIntervalSeconds=.25,exitCode=child.returncode,limitations='RSS: shared pages may be double-counted; Metal/unified GPU allocation not measured separately.'),indent=2)+'\n')
sys.exit(child.returncode)
