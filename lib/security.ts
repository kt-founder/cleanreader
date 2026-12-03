import {lookup} from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
const hosts=(process.env.ALLOWED_HOSTS||'truyenqqko.com').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
export function allowed(raw:string){const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.includes(u.hostname))throw new Error('URL hoặc tên miền chưa được cho phép');return u;}
export async function check(raw:string){const u=allowed(raw);const addresses=await lookup(u.hostname,{all:true});if(!addresses.length||addresses.some(a=>ipaddr.process(a.address).range()!=='unicast'))throw new Error('Địa chỉ mạng không hợp lệ');return u;}
