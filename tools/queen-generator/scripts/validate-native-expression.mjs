#!/usr/bin/env node
import {validateNativeExpression} from '../lib/native-expression-generation.mjs';
let input='';for await(const chunk of process.stdin){input+=chunk; if(input.length>1024*1024)throw Error('Native expression validation input too large');}
const {receipt,frame,anchor,rootHash}=JSON.parse(input);
await validateNativeExpression(receipt,frame,anchor,rootHash);
process.stdout.write(JSON.stringify({valid:true,scope:'native-source-lineage-and-role',anatomyRuntimeAccepted:false})+'\n');
