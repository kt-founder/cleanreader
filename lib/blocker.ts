import {PlaywrightBlocker} from '@ghostery/adblocker-playwright';
let engine:Promise<PlaywrightBlocker>|undefined;
export function blocker(){return engine??=PlaywrightBlocker.fromLists(fetch,[
'https://easylist.to/easylist/easylist.txt',
'https://easylist.to/easylist/easyprivacy.txt',
'https://abpvn.com/filter/abpvn.txt'
]).catch(e=>{engine=undefined;throw e;});}
