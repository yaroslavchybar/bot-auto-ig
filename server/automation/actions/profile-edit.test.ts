import { test } from 'node:test'
import { execFileSync } from 'node:child_process'

for (const scenario of [
  'avatar',
  'avatar not persisted',
  'avatar query only',
  'wrong account',
  'stopped',
]) {
  test(`browser profile edit: ${scenario}`, () => {
    execFileSync(
      'bun',
      [
        '--eval',
        `
      import { mock } from 'bun:test'
      import assert from 'node:assert/strict'
      import { promises as fs } from 'node:fs'
      import { tmpdir } from 'node:os'
      import path from 'node:path'
      import { visibleActionGeometry } from './server/automation/actions/action-locator.test-support.ts'
      const scenario=${JSON.stringify(scenario)}
      const root=await fs.mkdtemp(path.join(tmpdir(),'profile-edit-test-'))
      const image=path.join(root,'avatar.jpg');await fs.writeFile(image,'fixture')
      let url='https://www.instagram.com/',username='old',photo='old-photo',hidden=false
      const clicks=[]
      function control(key) {
        return {
          ...visibleActionGeometry,
          first(){return this},filter(){return this},
          locator(selector){return selector==='img'?control('photo-image'):control('center')},
          getByRole(role,options){return control(options?.name||'form')},
          getAttribute:async()=>photo,
          isVisible:async()=>true,
          waitFor:async options=>{
            if(options.state==='hidden'&&!hidden)throw Error('Save did not close the form')
          },
          setInputFiles:async payload=>{assert.equal(payload.mimeType,'image/jpeg');assert.equal(payload.buffer.toString(),'fixture');photo=scenario==='avatar query only'?'old-photo?new=1':'new-photo';hidden=true;clicks.push('upload')},
          click:async()=>{clicks.push(key)},
        }
      }
      const page={url:()=>url,reload:async()=>{if(scenario==='avatar not persisted')photo='old-photo'},
        getByRole:(role,options)=>control(options?.name||'form'),
        locator:selector=>control(selector==='main'?'main':selector.includes('input[type="file"]')?'file':'center'),
        waitForURL:async fn=>assert.equal(fn(new URL(url)),true),
      }
      mock.module('./server/automation/actions/profiles.ts',()=>({openOwnProfile:async()=>{assert.equal(new URL(url).hostname,'www.instagram.com');url='https://www.instagram.com/'+(scenario==='wrong account'?'someone_else':username)+'/';return true}}))
      mock.module('./server/automation/actions/instagram-state.ts',()=>({assertInstagramReady:async()=>{}}))
      mock.module('./server/automation/actions/navigation.ts',()=>({dismissPopups:async()=>false}))
      try {
        const {editProfileInBrowser}=await import('./server/automation/actions/profile-edit.ts')
        const result=await editProfileInBrowser(page,{kind:'avatar',currentUsername:'old',path:image},()=>{},()=>scenario==='stopped')
        assert.equal(result,scenario==='avatar'?'applied':scenario.startsWith('avatar ')?'uncertain':'failed')
        if(scenario==='avatar'){assert.equal(photo,'new-photo');assert.deepEqual(clicks,['Change profile photo','upload'])}
        if(['wrong account','stopped'].includes(scenario))assert.equal(clicks.includes('upload'),false)
      } finally {await fs.rm(root,{recursive:true,force:true})}
    `,
      ],
      { cwd: new URL('../../../', import.meta.url), encoding: 'utf8', timeout: 15_000 },
    )
  })
}
