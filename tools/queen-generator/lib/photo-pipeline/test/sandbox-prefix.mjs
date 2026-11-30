// This is a forwarding test fixture, NOT an offline sandbox policy or proof.
import {spawn} from 'node:child_process';
const [, , profile, writeRoot, executable, ...args]=process.argv;
if(!profile||!writeRoot||!executable)process.exit(90);
const child=spawn(executable,args,{stdio:'ignore',env:process.env,shell:false});
child.on('error',()=>process.exit(91));
child.on('exit',code=>process.exit(code??92));
