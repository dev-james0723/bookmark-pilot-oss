/* eslint-disable @typescript-eslint/no-require-imports */
// Package a locally built helper into a NEW staging directory only. Do not
// overwrite a live plugin or invoke installers, launch agents or network setup.
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const [input,destination]=process.argv.slice(2);
if(!input||!destination)throw Error('usage: stage-helper.cjs <built-executable> <new-staging-directory>');
const binary=fs.realpathSync(input),target=path.resolve(destination);
if(!fs.statSync(binary).isFile()||fs.statSync(binary).size>50*1024*1024||fs.existsSync(target))throw Error('invalid staging input or destination');
fs.accessSync(binary,fs.constants.X_OK);
fs.mkdirSync(target,{mode:0o700});
const out=path.join(target,'bookmark-pilot-native-video');
fs.copyFileSync(binary,out,fs.constants.COPYFILE_EXCL);fs.chmodSync(out,0o700);
const sha256=createHash('sha256').update(fs.readFileSync(out)).digest('hex');
fs.writeFileSync(path.join(target,'helper.json'),JSON.stringify({version:1,glass:'v0.16.0',sha256},null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({staged:target,sha256,installed:false}));
