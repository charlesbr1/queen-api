import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {HeadPipelineError, cancelled, requireThat} from './errors.mjs';

export async function runChild({executable, args, cwd, env, prefix, signal, graceMs = 1000, timeoutMs = 0}) {
  requireThat(signal===undefined || (typeof signal.aborted==='boolean' && typeof signal.addEventListener==='function' && typeof signal.removeEventListener==='function'),'CONFIG','Expected an AbortSignal');
  cancelled(signal);
  requireThat(Number.isSafeInteger(timeoutMs)&&timeoutMs>=0&&timeoutMs<=2147483647&&Number.isSafeInteger(graceMs)&&graceMs>=1&&graceMs<=60000,'CONFIG','Finite command deadline and termination grace required');
  requireThat(process.platform !== 'win32', 'PLATFORM', 'POSIX process groups are required');
  requireThat(Array.isArray(args) && args.every(x => typeof x === 'string' && !x.includes('\0')) && prefix?.executable && Array.isArray(prefix.args), 'CONFIG', 'Explicit subprocess argv and sandbox prefix required');
  let child, interrupted = false, escalation, escalationDone, timeout, stdoutLog, stderrLog;
  let resolveEscalation;
  const killGroup = sig => {
    if (child?.pid) try { process.kill(-child.pid,sig); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  };
  const stop = () => {
    if (interrupted) return;
    interrupted = true;
    // Keep escalation alive even if the parent closes first: descendants can
    // ignore TERM and keep running after their parent has exited.
    escalationDone = new Promise(resolve => { resolveEscalation=resolve; });
    try { killGroup('SIGTERM'); } catch { /* still escalate */ }
    escalation = setTimeout(() => { try { killGroup('SIGKILL'); } catch { /* group may already be gone */ } finally { resolveEscalation(); } },graceMs);
  };
  try {
    const token=randomUUID();
    // Private per-attempt evidence. Public progress/errors never include native
    // output; keeping local logs makes real model/tool failures diagnosable.
    stdoutLog=await fs.open(path.join(cwd,'native-'+token+'.stdout.log'),'wx',0o600);
    stderrLog=await fs.open(path.join(cwd,'native-'+token+'.stderr.log'),'wx',0o600);
    // The inner worker keeps the deadline even if this owner is interrupted.
    // The native command retains its exact sandbox prefix and environment.
    const command={executable:prefix.executable,args:[...prefix.args,executable,...args]};
    const bounded=timeoutMs>0?{executable:process.execPath,args:[path.join(import.meta.dirname,'bounded-command.mjs'),JSON.stringify({
      ...command,timeoutMs,graceMs,receipt:path.join(cwd,'native-'+token+'.lifecycle.json')})]}:command;
    child = spawn(bounded.executable,bounded.args,{cwd,env,detached:true,shell:false,stdio:['ignore',stdoutLog.fd,stderrLog.fd]});
    const closed = new Promise((resolve,reject) => {
      child.once('error',() => reject(new HeadPipelineError('SPAWN_FAILED','Local command could not start')));
      child.once('close',(code,termination) => resolve({code,termination}));
    });
    signal?.addEventListener('abort',stop,{once:true});
    if (signal?.aborted) stop();
    if (timeoutMs) timeout = setTimeout(stop,timeoutMs);
    const result = await closed;
    if (escalationDone) await escalationDone;
    if (interrupted) throw new HeadPipelineError(signal?.aborted ? 'CANCELLED' : 'TIMEOUT','Local command interrupted');
    requireThat(result.code === 0 && !result.termination,'CHILD_FAILED','Local command failed; see private native logs in the attempt directory');
  } finally {
    if (escalationDone) await escalationDone;
    clearTimeout(timeout); clearTimeout(escalation);
    await stdoutLog?.close();await stderrLog?.close();
    signal?.removeEventListener('abort',stop);
  }
}

/** A stage-specific bound can shorten a command, never disable its parent. */
export function commandDeadline(parent, execution = {}) {
  requireThat(Number.isSafeInteger(parent) && parent >= 0 && execution &&
    Object.keys(execution).every(key => key === 'timeoutMs'), 'CONFIG', 'Invalid command deadline');
  if (execution.timeoutMs === undefined) return parent;
  requireThat(Number.isSafeInteger(execution.timeoutMs) && execution.timeoutMs > 0,
    'CONFIG', 'A stage deadline must be positive');
  return parent ? Math.min(parent, execution.timeoutMs) : execution.timeoutMs;
}
