/* eslint-disable @typescript-eslint/no-explicit-any -- respons uji sengaja dinamis mengikuti amplop API. */
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { once } from 'node:events';
import type { Server } from 'node:http';
import { after, before, mock, test } from 'node:test';
import { closeTestDatabase, resetTestDatabase } from './test-db.ts';

process.env.NODE_ENV = 'test';
process.env.SEED_DEMO = '1';
process.env.SEED_PASSWORD = 'SvaraDemo123!';
process.env.SURVEY_IMAGES_DIR = 'server/test/.tmp-survey-images';

const { app } = await import('../app.ts');
const { seedDemoIfEmpty } = await import('../seed-data.ts');
const { sanitizeRichTextInput, stripRichText } = await import('../rich-text.ts');
const { inspectSurveyImage, validateImageUpload } = await import('../survey-images.ts');
const { respondentQuestionSignature } = await import('../routes/public.ts');
const { all, get, run } = await import('../db.ts');
const { rateLimit, resetRateLimits } = await import('../security.ts');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/Q842iQAAAABJRU5ErkJggg==','base64');
let server: Server | undefined;
let base = '';
let cookie = '';

interface Result { status:number; json:any; text:string; headers:Headers; bytes:Buffer }
async function req(path:string, options:{method?:string;body?:unknown;cookie?:string}={}):Promise<Result> {
  const hasBody=options.body!==undefined;
  const response=await fetch(`${base}${path}`,{method:options.method??(hasBody?'POST':'GET'),headers:{Accept:'application/json','X-Svara-Client':'web',...(hasBody?{'Content-Type':'application/json'}:{}),...(options.cookie?{Cookie:options.cookie}:{})},body:hasBody?JSON.stringify(options.body):undefined});
  const bytes=Buffer.from(await response.arrayBuffer()); const text=bytes.toString('utf8'); let json:any=null; try{json=JSON.parse(text)}catch{json=null}
  return {status:response.status,json,text,headers:response.headers,bytes};
}
function data<T>(r:Result):T{assert.ok(r.status<400,r.text);return r.json.data as T}

before(async()=>{
  await resetTestDatabase(); await seedDemoIfEmpty();
  server=app.listen(0,'127.0.0.1'); await once(server,'listening'); const address=server.address(); assert.ok(address&&typeof address==='object'); base=`http://127.0.0.1:${address.port}/api/v1`;
  const login=await req('/auth/login',{body:{email:'creator.a@svara.local',password:'SvaraDemo123!'}}); assert.equal(login.status,200,login.text); cookie=(login.headers.get('set-cookie')??'').split(';')[0]!;
});
after(async()=>{if(server){const closed=Promise.withResolvers<void>();server.close(e=>e?closed.reject(e):closed.resolve());server.closeAllConnections();await closed.promise} await closeTestDatabase()});

test('sanitasi allowlist menolak XSS dan strip ekspor menghasilkan teks polos',()=>{
  const dirty='<p onclick="x()">A <strong>tebal</strong> <script>alert(1)</script><a href="javascript:alert(1)">jahat</a><a href="data:text/html,x">data</a><a href="https://contoh.test">aman</a></p><ul><li>satu</li></ul>';
  const clean=sanitizeRichTextInput(dirty,'hint',1000);
  assert.equal(clean.includes('<script'),false);assert.equal(clean.includes('onclick'),false);assert.equal(clean.includes('javascript:'),false);assert.equal(clean.includes('data:'),false);
  assert.match(clean,/<strong>tebal<\/strong>/);assert.match(clean,/href="https:\/\/contoh\.test"/);assert.match(clean,/rel="noopener noreferrer"/);assert.match(clean,/target="_blank"/);
  assert.equal(stripRichText('<p>Satu</p><ul><li>dua</li></ul>'),'Satu\n\ndua');
});

test('magic bytes dan dimensi keempat jenis diverifikasi dari isi, bukan nama/MIME klaim',()=>{
  assert.deepEqual(inspectSurveyImage(PNG),{mimeType:'image/png',width:1,height:1});
  const gif=Buffer.concat([Buffer.from('GIF89a','ascii'),Buffer.from([1,0,1,0,0,0,0])]);
  assert.deepEqual(inspectSurveyImage(gif),{mimeType:'image/gif',width:1,height:1});
  const jpeg=Buffer.from([0xff,0xd8,0xff,0xc0,0x00,0x11,0x08,0x00,0x01,0x00,0x01,0x01,0x01,0x11,0x00,0,0,0,0,0,0,0xff,0xd9]);
  assert.deepEqual(inspectSurveyImage(jpeg),{mimeType:'image/jpeg',width:1,height:1});
  const webp=Buffer.alloc(30); webp.write('RIFF',0,'ascii'); webp.write('WEBPVP8X',8,'ascii'); webp[24]=0;webp[27]=0;
  assert.deepEqual(inspectSurveyImage(webp),{mimeType:'image/webp',width:1,height:1});
  assert.equal(inspectSurveyImage(Buffer.from('not an image')),null);
  assert.throws(()=>validateImageUpload(Buffer.alloc(5*1024*1024+1,1)),(error)=>typeof error==='object'&&error!==null&&(error as {status?:number}).status===422);
});



test('signature responden berubah untuk format hint dan metadata gambar tanpa mengubah kode',()=>{
  const question={id:'q1',version_id:'v1',code:'Q01',ord:1,type:'short_text',required:1,section:'Bagian 1',section_key:'sec',label:'Label',hint:'<p>Petunjuk</p>',group_code:null,dimension_code:null,direction:null};
  const image={id:'img1',survey_id:'s1',version_id:'v1',owner_type:'question',owner_key:'Q01',storage_key:'survey-images/img1.png',mime_type:'image/png',size_bytes:1,width:1,height:1,alt_text:null,sha256:'a',created_at:'',updated_at:''};
  const base=respondentQuestionSignature(question as never,[],[image as never]);
  assert.notEqual(respondentQuestionSignature({...question,hint:'<p>Petunjuk <strong>tebal</strong></p>'} as never,[],[image as never]),base);
  assert.notEqual(respondentQuestionSignature(question as never,[],[{...image,alt_text:'Alt'} as never]),base);
  assert.notEqual(respondentQuestionSignature(question as never,[],[]),base);
});

test('unggah, otorisasi, salin duplikat/pulihkan, dan penguncian versi gambar',async()=>{
  const created=await req('/surveys',{cookie,body:{title:'Uji gambar',owner_scope:'individual'}}); const survey=data<any>(created).survey;
  const payload={title:'Uji gambar',purpose:'<p>Tujuan <strong>aman</strong><script>x</script></p>',object_label:'Objek',instructions:'<p>Isi <em>jujur</em></p>',questions:[{code:'Q01',type:'short_text',required:true,section:'Bagian 1',section_key:'sec_main',label:'Tanggapan',hint:'<p>Petunjuk <u>ini</u><img src=x onerror=alert(1)></p>',group_code:null,dimension_code:null,direction:null,options:[]}]};
  const saved=await req(`/surveys/${survey.id}`,{cookie,method:'PUT',body:payload}); assert.equal(saved.status,200,saved.text);
  assert.equal((saved.json.data.survey.purpose as string).includes('<script'),false); assert.match(saved.json.data.questions[0].hint,/<u>ini<\/u>/); assert.equal((saved.json.data.questions[0].hint as string).includes('<img'),false);

  const bad=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',file_base64:Buffer.from('fake').toString('base64')}}); assert.equal(bad.status,422); assert.equal(bad.json.code,'invalid_image');
  const up=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',alt_text:'Ilustrasi pertanyaan',file_base64:PNG.toString('base64')}}); assert.equal(up.status,201,up.text);
  const image=data<any>(up).detail.images.find((row:any)=>row.owner_type==='question'&&row.owner_key==='Q01'); assert.equal(image.width,1);assert.equal(image.height,1);assert.equal(image.alt_text,'Ilustrasi pertanyaan');
  const sectionUp=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'section',owner_key:'sec_main',file_base64:PNG.toString('base64')}});
  assert.equal(sectionUp.status,422,sectionUp.text);
  assert.equal(sectionUp.json.code,'section_images_deprecated');
  const bannerUp=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'survey',owner_key:'banner',alt_text:'Banner survei',file_base64:PNG.toString('base64')}});
  assert.equal(bannerUp.status,201,bannerUp.text);
  const banner=data<any>(bannerUp).detail.images.find((row:any)=>row.owner_type==='survey'&&row.owner_key==='banner');
  assert.ok(banner,'banner survei harus tersimpan');

  const anon=await req(`/surveys/${survey.id}/images/${image.id}/file`); assert.equal(anon.status,401);
  const own=await req(`/surveys/${survey.id}/images/${image.id}/file`,{cookie}); assert.equal(own.status,200);assert.equal(Buffer.compare(own.bytes,PNG),0);assert.equal(own.headers.get('content-type'),'image/png');

  const pub=await req(`/surveys/${survey.id}/publish`,{cookie,method:'POST'}); assert.equal(pub.status,200,pub.text); const token=pub.json.data.publicLink.token; assert.ok(token);
  const pubImg=await req(`/public/surveys/${token}/images/${image.id}`); assert.equal(pubImg.status,200,pubImg.text);assert.equal(Buffer.compare(pubImg.bytes,PNG),0);
  const wrong=await req(`/public/surveys/token-salah/images/${image.id}`); assert.equal(wrong.status,404);
  const patchPublished=await req(`/surveys/${survey.id}/images/${image.id}`,{cookie,method:'PATCH',body:{alt_text:'baru'}}); assert.equal(patchPublished.status,404);

  // Simpan perubahan instrumen: draf baru menyalin metadata versi terbit, dengan id metadata baru.
  const revised={...payload,questions:[{...payload.questions[0],label:'Tanggapan revisi'},{...payload.questions[0],code:'Q02',required:false,label:'Pertanyaan baru'}]};
  const next=await req(`/surveys/${survey.id}`,{cookie,method:'PUT',body:revised}); assert.equal(next.status,200,next.text);
  const copied=(next.json.data.images as any[]).filter((row)=>row.owner_key==='Q01'); assert.equal(copied.length>=2,true);
  const draftVersion=next.json.data.versions.find((row:any)=>row.status==='draft');
  assert.ok(draftVersion,'draf revisi harus ada');
  const copiedDraft=(next.json.data.images as any[]).find((row)=>row.version_id===draftVersion.id&&row.owner_type==='question'&&row.owner_key==='Q01');
  assert.ok(copiedDraft,'gambar terbit harus tersalin ke draf');
  const copiedBanner=(next.json.data.images as any[]).find((row)=>row.version_id===draftVersion.id&&row.owner_type==='survey'&&row.owner_key==='banner');
  assert.ok(copiedBanner,'banner harus ikut tercopy antar versi');

  const lockedPatch=await req(`/surveys/${survey.id}/images/${copiedDraft.id}`,{cookie,method:'PATCH',body:{alt_text:'tidak boleh'}});
  assert.equal(lockedPatch.status,409,lockedPatch.text);
  assert.equal(lockedPatch.json.code,'published_image_locked');
  const lockedDelete=await req(`/surveys/${survey.id}/images/${copiedDraft.id}`,{cookie,method:'DELETE'});
  assert.equal(lockedDelete.status,409,lockedDelete.text);
  assert.equal(lockedDelete.json.code,'published_image_locked');
  const lockedReplace=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',file_base64:PNG.toString('base64')}});
  assert.equal(lockedReplace.status,409,lockedReplace.text);
  assert.equal(lockedReplace.json.code,'published_image_locked');
  const bannerDelete=await req(`/surveys/${survey.id}/images/${copiedBanner.id}`,{cookie,method:'DELETE'});
  const imagesAfterDelete=data<any>(bannerDelete).images;
  assert.equal(imagesAfterDelete.some((row:any)=>row.id===copiedBanner.id),false);
  assert.deepEqual(imagesAfterDelete.find((row:any)=>row.id===banner.id),banner);
  const stillPublished=await req(`/public/surveys/${token}/images/${banner.id}`);
  assert.equal(stillPublished.status,200);
  assert.deepEqual(stillPublished.bytes,PNG);

  const newUpload=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q02',file_base64:PNG.toString('base64')}});
  assert.equal(newUpload.status,201,newUpload.text);
  const newImage=data<any>(newUpload).detail.images.find((row:any)=>row.version_id===draftVersion.id&&row.owner_key==='Q02');
  assert.ok(newImage,'gambar draft baru harus tersimpan');
  const newDelete=await req(`/surveys/${survey.id}/images/${newImage.id}`,{cookie,method:'DELETE'});
  assert.equal(newDelete.status,200,newDelete.text);

  const dup=await req(`/surveys/${survey.id}/duplicate`,{cookie,method:'POST'}); assert.equal(dup.status,201,dup.text); assert.equal((dup.json.data.images as any[]).some((row)=>row.owner_key==='Q01'),true);
  const restore=await req(`/surveys/${survey.id}/versions/${pub.json.data.version.id}/restore`,{cookie,method:'POST',body:{}}); assert.equal(restore.status,200,restore.text); assert.equal((restore.json.data.images as any[]).some((row)=>row.owner_key==='Q01'),true);
});

async function publishBannerFixture(title: string) {
  const { survey } = data<any>(await req('/surveys', { cookie, body: { title, owner_scope: 'organization' } }));
  const surveyPath = `/surveys/${survey.id}`;
  const question = {
    code: 'Q01', type: 'single_choice', required: true, section: 'Bagian 1', section_key: 'sec_main',
    label: 'Pertanyaan sintetis', options: [{ label: 'Opsi sintetis A', value: 0 }, { label: 'Opsi sintetis B', value: 1 }],
  };
  data(await req(surveyPath, { cookie, method: 'PUT', body: { title, purpose: 'Tujuan uji', object_label: 'Objek', instructions: '', questions: [question] } }));
  const upload = async (owner_type: 'survey' | 'question', owner_key: string, alt_text: string) => {
    const result = data<any>(await req(`${surveyPath}/images`, {
      cookie, body: { owner_type, owner_key, alt_text, file_base64: PNG.toString('base64') },
    }));
    return result.detail.images.find((row: any) => row.id === result.image_id);
  };
  const banner = await upload('survey', 'banner', 'Banner terbit');
  const questionImage = await upload('question', question.code, 'Ilustrasi sintetis');
  const { publicLink } = data<any>(await req(`${surveyPath}/publish`, { cookie, method: 'POST' }));
  return { surveyPath, publicPath: `/public/surveys/${publicLink.token}`, banner, questionImage, question };
}

test('Pengantar untuk tautan aktif hanya mengirim banner terbit sebelum persetujuan', async () => {
  const { surveyPath, publicPath, banner, questionImage, question } = await publishBannerFixture('Uji banner Pengantar');
  const intro = data<any>(await req(publicPath));
  assert.deepEqual(intro.questions, []);
  assert.deepEqual(intro.options, []);
  assert.deepEqual(intro.images, [banner]);
  assert.equal((await req(`${publicPath}/images/${banner.id}`)).status, 200);

  const invite = data<any>(await req(`${surveyPath}/invitations`, {
    cookie, body: { label: 'Peserta sintetis', expires_at: '2099-01-01' },
  }));
  const invitePath = `/public/surveys/${invite.token}`;
  const invitedIntro = data<any>(await req(invitePath));
  assert.deepEqual(invitedIntro.questions, []);
  assert.deepEqual(invitedIntro.options, []);
  assert.deepEqual(invitedIntro.images, [banner]);
  assert.equal((await req(`${invitePath}/images/${banner.id}`)).status, 200);

  const unconsented = await req(`${publicPath}/form`);
  assert.equal(unconsented.status, 403, unconsented.text);
  assert.equal(unconsented.json.code, 'consent_required');
  assert.equal(unconsented.json.data, undefined);
  const consent = await req(`${publicPath}/consent`, {
    body: { version_id: intro.consent_version, respondent_click: true, eligibility: true },
  });
  assert.equal(consent.status, 201, consent.text);
  const respondentCookie = (consent.headers.get('set-cookie') ?? '').split(';')[0]!;
  const form = data<any>(await req(`${publicPath}/form?consent_id=${consent.json.data.consent_id}`, { cookie: respondentCookie }));
  assert.deepEqual(form.questions.map((row: any) => row.label), [question.label]);
  assert.deepEqual(form.options.map((row: any) => row.label), question.options.map((option) => option.label));
  assert.deepEqual(form.images.find((row: any) => row.id === questionImage.id), questionImage);

  await req(`/invitations/${invite.invitation.id}/revoke`, { cookie, method: 'POST' });
  const revokedIntro = data<any>(await req(invitePath));
  assert.equal(revokedIntro.state, 'revoked');
  assert.deepEqual(revokedIntro.images, []);
  data(await req(`${surveyPath}/close`, { cookie, method: 'POST' }));
  const closedIntro = data<any>(await req(publicPath));
  assert.equal(closedIntro.state, 'closed');
  assert.deepEqual(closedIntro.images, []);
});

test('Hapus banner tanpa draf membuat draf tanpa mengubah versi terbit sampai publikasi berikutnya', async () => {
  const { surveyPath, publicPath, banner, questionImage } = await publishBannerFixture('Uji hapus banner tanpa draf');
  const beforeDelete = data<any>(await req(surveyPath, { cookie }));
  assert.equal(beforeDelete.versions.some((row: any) => row.status === 'draft'), false);

  const deleteQuestion = await req(`${surveyPath}/images/${questionImage.id}`, { cookie, method: 'DELETE' });
  assert.equal(deleteQuestion.status, 404, deleteQuestion.text);
  const detail = data<any>(await req(`${surveyPath}/images/${banner.id}`, { cookie, method: 'DELETE' }));
  const draft = detail.versions.find((row: any) => row.status === 'draft');
  assert.ok(draft);
  assert.equal(detail.versions.find((row: any) => row.status === 'published').id, banner.version_id);
  assert.deepEqual(detail.images.filter((row: any) => row.owner_type === 'survey'), [banner]);
  assert.ok(detail.images.some((row: any) => row.version_id === draft.id && row.owner_key === questionImage.owner_key));
  assert.deepEqual(data<any>(await req(publicPath)).images, [banner]);
  const publicFile = await req(`${publicPath}/images/${banner.id}`);
  assert.equal(publicFile.status, 200);
  assert.deepEqual(publicFile.bytes, PNG);

  data(await req(`${surveyPath}/publish`, { cookie, method: 'POST' }));
  assert.deepEqual(data<any>(await req(publicPath)).images, []);
  assert.equal((await req(`${publicPath}/images/${banner.id}`)).status, 404);
  const historicalFile = await req(`${surveyPath}/images/${banner.id}/file`, { cookie });
  assert.equal(historicalFile.status, 200);
  assert.deepEqual(historicalFile.bytes, PNG);
});

test('berkas gambar dibatasi 3000 per 10 menit per IP+token publik dan 300 per akun pengelola', async()=>{
  resetRateLimits();
  const publishImageSurvey=async(title:string)=>{
    const created=await req('/surveys',{cookie,body:{title,owner_scope:'organization'}}); const survey=data<any>(created).survey;
    const payload={title,purpose:'Tujuan',object_label:'Objek',instructions:'Instruksi',questions:[{code:'Q01',type:'short_text',required:true,section:'Bagian 1',section_key:'sec_main',label:'Tanggapan',hint:null,group_code:null,dimension_code:null,direction:null,options:[]}]};
    const saved=await req(`/surveys/${survey.id}`,{cookie,method:'PUT',body:payload}); assert.equal(saved.status,200,saved.text);
    const upload=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',file_base64:PNG.toString('base64')}}); assert.equal(upload.status,201,upload.text);
    const image=data<any>(upload).detail.images.find((row:any)=>row.owner_key==='Q01');
    const published=await req(`/surveys/${survey.id}/publish`,{cookie,method:'POST'}); assert.equal(published.status,200,published.text);
    return {survey,image,token:published.json.data.publicLink.token as string};
  };
  const burst=async(path:string,options:{cookie?:string}={})=>{
    const results:Result[]=[];
    for(let offset=0;offset<301;offset+=50){
      results.push(...await Promise.all(Array.from({length:Math.min(50,301-offset)},()=>req(path,options))));
    }
    return results;
  };
  const first=await publishImageSurvey('Rate gambar satu');
  for(let used=0;used<2700;used+=1) rateLimit({key:`survey-image-public:127.0.0.1:${first.token}`,limit:3000,windowMs:600_000});
  const publicResults=await burst(`/public/surveys/${first.token}/images/${first.image.id}`);
  assert.equal(publicResults.filter((row)=>row.status===200).length,300);
  const publicLimited=publicResults.find((row)=>row.status===429);
  assert.ok(publicLimited,'request publik ke-3001 harus ditolak');
  assert.equal(publicLimited?.json.code,'rate_limited');
  assert.equal(publicLimited?.json.error,'Terlalu banyak permintaan. Coba lagi nanti.');
  const publicOk=publicResults.find((row)=>row.status===200);
  assert.equal(publicOk?.headers.get('content-type'),'image/png');
  assert.equal(publicOk?.headers.get('x-content-type-options'),'nosniff');
  assert.equal(publicOk?.headers.get('cache-control'),'private, max-age=300');
  assert.equal(publicOk?.headers.get('content-length'),String(PNG.length));
  assert.equal(Buffer.compare(publicOk!.bytes,PNG),0);

  const second=await publishImageSurvey('Rate gambar dua');
  const otherToken=await req(`/public/surveys/${second.token}/images/${second.image.id}`);
  assert.equal(otherToken.status,200,'bucket publik harus dipisah per token');

  const privateResults=await burst(`/surveys/${first.survey.id}/images/${first.image.id}/file`,{cookie});
  assert.equal(privateResults.filter((row)=>row.status===200).length,300);
  const privateLimited=privateResults.find((row)=>row.status===429);
  assert.ok(privateLimited,'request pengelola ke-301 harus ditolak');
  assert.equal(privateLimited?.json.code,'rate_limited');
  assert.equal(privateLimited?.json.error,'Terlalu banyak permintaan. Coba lagi nanti.');
  const privateOk=privateResults.find((row)=>row.status===200);
  assert.equal(privateOk?.headers.get('content-type'),'image/png');
  assert.equal(privateOk?.headers.get('x-content-type-options'),'nosniff');
  assert.equal(privateOk?.headers.get('cache-control'),'private, no-store');
  assert.equal(privateOk?.headers.get('content-length'),String(PNG.length));
  assert.equal(Buffer.compare(privateOk!.bytes,PNG),0);

  const orgLogin=await req('/auth/login',{body:{email:'orgadmin@svara.local',password:'SvaraDemo123!'}}); assert.equal(orgLogin.status,200,orgLogin.text);
  const orgCookie=(orgLogin.headers.get('set-cookie')??'').split(';')[0]!;
  const otherAccount=await req(`/surveys/${first.survey.id}/images/${first.image.id}/file`,{cookie:orgCookie});
  assert.equal(otherAccount.status,200,'bucket pengelola harus dipisah per akun');
});


test('kegagalan cleanup object gambar yatim tidak memutus respons dan tercatat tanpa path/rahasia', async()=>{
  const created=await req('/surveys',{cookie,body:{title:'Cleanup gambar',owner_scope:'individual'}}); const survey=data<any>(created).survey;
  const payload={title:'Cleanup gambar',purpose:'Tujuan',object_label:'Objek',instructions:'Instruksi',questions:[{code:'Q01',type:'short_text',required:true,section:'Bagian 1',section_key:'sec_main',label:'Tanggapan',hint:null,group_code:null,dimension_code:null,direction:null,options:[]}]};
  const saved=await req(`/surveys/${survey.id}`,{cookie,method:'PUT',body:payload}); assert.equal(saved.status,200,saved.text);
  const upload=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',file_base64:PNG.toString('base64')}}); assert.equal(upload.status,201,upload.text);
  const firstImage=data<any>(upload).detail.images.find((row:any)=>row.owner_key==='Q01');
  const stored=await get<{storage_key:string}>('SELECT storage_key FROM survey_images WHERE id = ?',firstImage.id);
  assert.ok(stored,'metadata object gambar pertama harus ada');
  const objectName=stored.storage_key.replace(/^survey-images\//u,'');
  const objectPath=resolve(process.cwd(),process.env.SURVEY_IMAGES_DIR ?? 'server/test/.tmp-survey-images',objectName);
  await rm(objectPath,{force:true});
  await mkdir(objectPath,{recursive:true});

  const errorLog=mock.method(console,'error',()=>{});
  try {
    const replacement=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',file_base64:PNG.toString('base64')}});
    assert.equal(replacement.status,201,replacement.text,'kegagalan cleanup tidak boleh memutus respons unggah pengganti');
  } finally {
    errorLog.mock.restore();
    await rm(objectPath,{recursive:true,force:true});
  }
  assert.equal(errorLog.mock.callCount(),1,'kegagalan cleanup harus dilaporkan ke log operator');
  const message=(errorLog.mock.calls[0]?.arguments ?? []).map(String).join(' ');
  assert.match(message,/cleanup object yatim gagal/);
  assert.match(message,new RegExp(firstImage.id),'log memuat ID object yang gagal dibersihkan');
  assert.equal(message.includes(objectPath),false,'log tidak boleh memuat path lokal/error mentah');
});

test('PATCH dan DELETE gambar survei menulis audit dalam transaksi yang sama', async()=>{
  const created=await req('/surveys',{cookie,body:{title:'Audit gambar',owner_scope:'individual'}}); const survey=data<any>(created).survey;
  const payload={title:'Audit gambar',purpose:'Tujuan',object_label:'Objek',instructions:'Instruksi',questions:[{code:'Q01',type:'short_text',required:true,section:'Bagian 1',section_key:'sec_main',label:'Tanggapan',hint:null,group_code:null,dimension_code:null,direction:null,options:[]}]};
  const saved=await req(`/surveys/${survey.id}`,{cookie,method:'PUT',body:payload}); assert.equal(saved.status,200,saved.text);
  const upload=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',alt_text:'Alt awal',file_base64:PNG.toString('base64')}}); assert.equal(upload.status,201,upload.text);
  const firstImage=data<any>(upload).detail.images.find((row:any)=>row.owner_key==='Q01');

  const patched=await req(`/surveys/${survey.id}/images/${firstImage.id}`,{cookie,method:'PATCH',body:{alt_text:'Alt final'}}); assert.equal(patched.status,200,patched.text);
  const deleted=await req(`/surveys/${survey.id}/images/${firstImage.id}`,{cookie,method:'DELETE'}); assert.equal(deleted.status,200,deleted.text);
  const audited=await all<{action:string}>(
    `SELECT action FROM audit_logs WHERE object = ? AND action IN ('Ubah gambar survei', 'Hapus gambar survei') ORDER BY at, id`,
    survey.id,
  );
  assert.deepEqual(audited.map((row)=>row.action),['Ubah gambar survei','Hapus gambar survei']);

  const replacement=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',alt_text:'Alt transaksi',file_base64:PNG.toString('base64')}}); assert.equal(replacement.status,201,replacement.text);
  const secondImage=data<any>(replacement).detail.images.find((row:any)=>row.owner_key==='Q01');
  await run(`CREATE OR REPLACE FUNCTION test_block_image_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.action IN ('Ubah gambar survei', 'Hapus gambar survei') THEN
        RAISE EXCEPTION 'simulasi audit gambar gagal';
      END IF;
      RETURN NEW;
    END
  $$`);
  await run('CREATE TRIGGER test_block_image_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION test_block_image_audit()');
  try {
    const errorLog = mock.method(console, 'error', () => {});
    try {
      const failedPatch=await req(`/surveys/${survey.id}/images/${secondImage.id}`,{cookie,method:'PATCH',body:{alt_text:'Alt tidak boleh tersimpan'}});
      assert.equal(failedPatch.status,500,failedPatch.text);
      const afterPatch=await get<{alt_text:string|null}>('SELECT alt_text FROM survey_images WHERE id = ?',secondImage.id);
      assert.equal(afterPatch?.alt_text,'Alt transaksi','PATCH tanpa audit harus rollback');

      const failedDelete=await req(`/surveys/${survey.id}/images/${secondImage.id}`,{cookie,method:'DELETE'});
      assert.equal(failedDelete.status,500,failedDelete.text);
      assert.ok(await get('SELECT id FROM survey_images WHERE id = ?',secondImage.id),'DELETE tanpa audit harus rollback');
    } finally {
      errorLog.mock.restore();
    }
  } finally {
    await run('DROP TRIGGER IF EXISTS test_block_image_audit ON audit_logs');
    await run('DROP FUNCTION IF EXISTS test_block_image_audit()');
  }
});

test('diff survey_updated menandai kode pertanyaan saat gambar/format tampilan berubah',async()=>{
  const created=await req('/surveys',{cookie,body:{title:'Uji diff gambar',owner_scope:'individual'}}); const survey=data<any>(created).survey;
  const payload={title:'Uji diff gambar',purpose:'Tujuan',object_label:'Objek',instructions:'Instruksi',questions:[{code:'Q01',type:'short_text',required:true,section:'Bagian 1',section_key:'sec_main',label:'Tanggapan',hint:'<p>Petunjuk</p>',group_code:null,dimension_code:null,direction:null,options:[]}]};
  await req(`/surveys/${survey.id}`,{cookie,method:'PUT',body:payload});
  const firstPub=await req(`/surveys/${survey.id}/publish`,{cookie,method:'POST'}); const token=firstPub.json.data.publicLink.token;
  const intro=await req(`/public/surveys/${token}`); const consentVersion=intro.json.data.consent_version;
  const consent=await req(`/public/surveys/${token}/consent`,{body:{version_id:consentVersion,respondent_click:true,eligibility:true}}); assert.equal(consent.status,201,consent.text);
  const respondentCookie=(consent.headers.get('set-cookie')??'').split(';')[0]!; const consentId=consent.json.data.consent_id;

  const restoreDraft=await req(`/surveys/${survey.id}/versions/${firstPub.json.data.version.id}/restore`,{cookie,method:'POST',body:{}}); assert.equal(restoreDraft.status,200,restoreDraft.text);
  const detail=data<any>(await req(`/surveys/${survey.id}`,{cookie}));
  const draftVersion=detail.versions.find((row:any)=>row.status==='draft');
  assert.equal(detail.images.some((row:any)=>row.version_id===draftVersion.id&&row.owner_key==='Q01'),false,'draf uji ini memulai tanpa gambar agar penambahan tetap boleh');
  const added=await req(`/surveys/${survey.id}/images`,{cookie,body:{owner_type:'question',owner_key:'Q01',alt_text:'Alt baru',file_base64:PNG.toString('base64')}}); assert.equal(added.status,201,added.text);
  const secondPub=await req(`/surveys/${survey.id}/publish`,{cookie,method:'POST'}); assert.equal(secondPub.status,200,secondPub.text);

  const stale=await req(`/public/surveys/${token}/review?consent_id=${encodeURIComponent(consentId)}`,{cookie:respondentCookie});
  assert.equal(stale.status,409,stale.text); assert.equal(stale.json.code,'survey_updated');
  assert.deepEqual(stale.json.details.changed_question_codes,['Q01']); assert.deepEqual(stale.json.details.new_question_codes,[]);
});


test('editor gambar Susun menampilkan satu gambar dengan alt otomatis dan aksi ikon yang bernama', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SurveyImageEditor } = await import('../../src/screens/survey-image-editor.tsx');
  const image = {
    id: 'img_ui', version_id: 'v_ui', owner_type: 'question' as const, owner_key: 'Q01',
    mime_type: 'image/png' as const, size_bytes: 10, width: 320, height: 180, alt_text: null, sha256: 'x',
  };
  const html = renderToStaticMarkup(createElement(SurveyImageEditor, {
    surveyId: 's_ui', image, ownerType: 'question', ownerKey: 'Q01', label: 'Apa tanggapan Anda?', onBeforeUpload: async () => true,
  }));
  assert.equal((html.match(/<img\b/g) ?? []).length, 1);
  assert.match(html, /alt="Apa tanggapan Anda\?"/);
  assert.match(html, /aria-label="Ganti gambar"/);
  assert.match(html, /aria-label="Hapus gambar"/);
  assert.doesNotMatch(html, /Teks alternatif/);
});

test('gambar instrumen tidak meregang di wadah flex sehingga kanvas Susun dan responden sama ukurannya', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { SurveyImageFigure } = await import('../../src/components/SurveyImage.tsx');
  const html = renderToStaticMarkup(createElement(SurveyImageFigure, { image: { width: 400, height: 200, alt_text: null }, src: '/x.png', className: 'max-h-72 w-auto' }));
  assert.match(html, /class="[^"]*\bmx-auto\b/, 'margin auto menengahkan sekaligus menonaktifkan stretch flex');
  assert.match(html, /width="400"/);
});
