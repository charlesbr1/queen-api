import test from 'node:test';
import assert from 'node:assert/strict';
import {detectInternalMouthGateTransitions, queensMouthGateGainAt} from '../../src/buddy/speech/pcm-mouth-gate.js';
import {speechSampleTime} from '@cercle/queen-commons/internal/buddy/speech/speech-sample-time';

test('Pause settling uses available silence, preserving acoustic edges and closure',()=>{
 for(const silence of [.18,.4]){
  const rate=16000,pcm=new Float32Array(Math.round((1+silence)*rate));
  for(let i=0;i<pcm.length;i++)if(i<.5*rate||i>=(.5+silence)*rate)pcm[i]=.2*Math.sin(i*2*Math.PI*220/rate);
  const measured: [number, number][] = [];
  let onset: number | undefined;
  const gates=detectInternalMouthGateTransitions([pcm],rate,speechSampleTime(pcm.length),{
    onStart(sample){onset=sample;},
    onPause(start,resume){measured.push([start,resume]);},
  });
  assert.equal(gates.length,4);
  const [start,closed,reopen,end]=Array.from(gates);
  assert.equal(onset,0);
  assert.equal(measured.length,1);
  const [quiet,resume]=measured[0]!;
  assert.ok(Math.abs(quiet/rate-.5)<=.01);
  assert.ok(Math.abs(resume/rate-(.5+silence))<=.01);
  assert.ok(quiet<start!&&resume>end!);
  assert.ok(start!>=.5*rate&&end!<=(.5+silence)*rate);
  assert.ok(closed!-start!>=.04*rate&&closed!-start!<=.08*rate);
  assert.ok(reopen!-closed!>=.04*rate);
  if(silence>.3)assert.equal(closed!-start!,.08*rate);
  assert.equal(queensMouthGateGainAt(gates,speechSampleTime(Math.round((closed!+reopen!)/2))),0);
  assert.equal(queensMouthGateGainAt(gates,speechSampleTime(end!)),1);
 }
});

test('the voice onset ignores a click at the start of a synthesized segment', () => {
 const rate = 16000;
 const pcm = new Float32Array(rate);
 for (let i = 0; i < .006 * rate; i++) pcm[i] = .014 * Math.sin(i * 2 * Math.PI * 830 / rate);
 for (let i = .18 * rate; i < pcm.length; i++) pcm[i] = .2 * Math.sin(i * 2 * Math.PI * 220 / rate);
 let onset: number | undefined;
 detectInternalMouthGateTransitions([pcm], rate, speechSampleTime(pcm.length), {
  onStart(sample){onset = sample / rate;},
 });
 assert.ok(onset !== undefined && Math.abs(onset - .18) <= .01);
});
