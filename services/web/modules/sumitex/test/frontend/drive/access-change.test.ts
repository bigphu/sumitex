import { expect } from 'chai'
import type { Tag } from '../../../../../app/src/Features/Tags/types'
import {
  accessChange,
  describeAudience,
  describeAccess,
} from '../../../frontend/js/drive/access-change'

const person = (name: string, role: 'viewer' | 'editor' = 'viewer') => ({
  id: name.toLowerCase(),
  name,
  role,
})
const tag = (id: string, more: Partial<Tag> = {}) =>
  ({ _id: id, name: id, user_id: 'me', project_ids: [], ...more }) as Tag

// Teaching (An views, Bình edits) › Week 1; Papers (An edits, a link);
// Private; Notes (shared with Chi)
const tags = [
  tag('teaching', {
    shared_to: { people: [person('An'), person('Bình', 'editor')], link: null },
    project_ids: ['slides'],
  }),
  tag('week1', { parent_id: 'teaching', project_ids: ['lab', 'theirs'], shortcut_ids: ['theirs'] }),
  tag('papers', { shared_to: { people: [person('An', 'editor')], link: 'viewer' } }),
  tag('private', { project_ids: ['diary'] }),
  tag('notes', { shared_to: { people: [person('Chi')], link: null } }),
]
const owns = (id: string) => id !== 'theirs'
const said = (items: { projects?: string[]; folders?: string[] }, target: string | null, done = true) => {
  const change = accessChange(tags, { projects: [], folders: [], ...items }, target, owns)
  return change && describeAccess(change, done)
}

describe('SumiTeX drive: who a move shares with', function () {
  it('says nothing when nobody gains or loses', function () {
    expect(said({ projects: ['diary'] }, null)).to.equal(null)
    expect(said({ projects: ['slides'] }, 'week1')).to.equal(null)
    // a shortcut shares nothing
    expect(said({ projects: ['theirs'] }, 'papers')).to.equal(null)
  })

  it('counts the sharing of the folders above', function () {
    expect(said({ projects: ['diary'] }, 'week1')).to.equal('Now shared with An and Bình.')
    expect(said({ projects: ['lab'] }, 'private')).to.equal('No longer shared with An and Bình.')
    expect(said({ projects: ['diary'] }, 'week1', false)).to.equal('This shares it with An and Bình.')
  })

  it('says who can do more or less, and names the link', function () {
    expect(said({ projects: ['slides'] }, 'papers')).to.equal(
      'Now shared with anyone with the folder’s link. No longer shared with Bình. An can now edit it.'
    )
  })

  it('takes a folder’s own sharing along', function () {
    expect(said({ folders: ['notes'] }, 'private')).to.equal(null)
    expect(said({ folders: ['notes'] }, 'teaching')).to.equal('Now shared with An and Bình.')
    expect(said({ folders: ['week1'] }, null)).to.equal('No longer shared with An and Bình.')
  })

  it('shortens a long list', function () {
    const crowd = [
      tag('class', {
        shared_to: { people: ['A', 'B', 'C', 'D', 'E'].map(n => person(n)), link: null },
      }),
    ]
    const change = accessChange(crowd, { projects: ['x'], folders: [] }, 'class', () => true)!
    expect(describeAccess(change, true)).to.equal('Now shared with A, B and 3 others.')
  })
})

describe('SumiTeX drive: folders shared with you', function () {
  // Ann's Course (you may add) › Labs; and yours
  const shared = [
    tag('course', { user_id: 'ann', shared: { role: 'editor', owner: 'Ann Le', can_add: true } }),
    tag('labs', { user_id: 'ann', parent_id: 'course', shared: { role: 'editor', owner: 'Ann Le', can_add: true, link: true } }),
    ...tags,
  ]
  const move = (project: string, target: string | null) => {
    const change = accessChange(shared, { projects: [project], folders: [] }, target, owns)
    return change && describeAccess(change, false)
  }

  it('says whom your project is shared with there', function () {
    expect(move('diary', 'course')).to.equal(
      'This shares it with Ann Le and everyone in “course”.'
    )
    expect(move('diary', 'labs')).to.equal(
      'This shares it with Ann Le, everyone in “course” and anyone with the folder’s link.'
    )
  })

  it('sums up who has a folder', function () {
    const says = (id: string) => describeAudience(shared, shared.find(tag => tag._id === id)!)
    expect(says('private')).to.equal('Only you')
    expect(says('notes')).to.equal('Shared with Chi')
    expect(says('week1')).to.equal('Shared with 2 people')
    expect(says('papers')).to.equal('Shared with An and by link')
    expect(says('course')).to.equal('Shared by Ann Le · you can edit')
  })
})
