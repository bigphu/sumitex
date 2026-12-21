// SumiTeX: dashboard folders (nested tags), guide Phase 5
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import TagsList from '../../../../../../frontend/js/features/project-list/components/sidebar/tags-list'
import { projectsData } from '../../fixtures/projects-data'
import { renderWithProjectListContext } from '../../helpers/render-with-context'
import {
  flattenFolders,
  folderProjectIds,
  moveProblem,
} from '../../../../../../modules/sumitex/frontend/js/folders/folder-tree'

// Courses › CS101 › Week 1, and Notes on its own
const tags = [
  { _id: 'courses', user_id: 'u', name: 'Courses', project_ids: [] },
  {
    _id: 'cs101',
    user_id: 'u',
    name: 'CS101',
    parent_id: 'courses',
    project_ids: [projectsData[0].id],
  },
  {
    _id: 'week1',
    user_id: 'u',
    name: 'Week 1',
    parent_id: 'cs101',
    project_ids: [projectsData[1].id],
  },
  {
    _id: 'notes',
    user_id: 'u',
    name: 'Notes',
    parent_id: 'gone', // its parent was deleted elsewhere: top level
    project_ids: [projectsData[0].id],
  },
]

describe('SumiTeX folder tree', function () {
  it('lists folders in tree order with their depth', function () {
    expect(
      flattenFolders(tags).map(({ tag, depth }) => `${depth}:${tag.name}`)
    ).to.deep.equal(['0:Courses', '1:CS101', '2:Week 1', '0:Notes'])
  })

  it('hides the folders inside a folded one', function () {
    expect(
      flattenFolders(tags, new Set(['cs101'])).map(({ tag }) => tag.name)
    ).to.deep.equal(['Courses', 'CS101', 'Notes'])
  })

  it('counts a folder’s projects with its subfolders’', function () {
    expect([...folderProjectIds(tags, 'courses')]).to.have.members([
      projectsData[0].id,
      projectsData[1].id,
    ])
  })

  it('refuses to put a folder inside itself', function () {
    expect(moveProblem(tags, 'courses', 'week1')).to.equal(
      'A folder cannot go inside itself'
    )
    expect(moveProblem(tags, 'week1', null)).to.equal(null)
  })
})

describe('<TagsList /> as folders', function () {
  beforeEach(async function () {
    global.localStorage.clear()
    window.metaAttributesCache.set('ol-tags', tags)
    window.metaAttributesCache.set('ol-ExposedSettings', { isOverleaf: true })
    fetchMock.post('/sumitex/folders', {
      _id: 'week2',
      name: 'Week 2',
      parent_id: 'cs101',
      project_ids: [],
    })
    fetchMock.post('express:/sumitex/folders/:tagId/projects', 200)
    fetchMock.post('express:/sumitex/folders/:tagId/move', 204)

    renderWithProjectListContext(<TagsList />)
    await fetchMock.callHistory.flush(true)
    await waitFor(
      () => expect(fetchMock.callHistory.called('/api/project')).to.be.true
    )
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('shows the tree, with totals that include subfolders', async function () {
    await screen.findByRole('button', { name: 'Courses (2)' })
    await screen.findByRole('button', { name: 'CS101 (2)' })
    await screen.findByRole('button', { name: 'Week 1 (1)' })
    const depths = Array.from(document.querySelectorAll('li.sx-folder')).map(
      li => (li as HTMLElement).style.getPropertyValue('--sx-folder-depth')
    )
    expect(depths).to.deep.equal(['0', '1', '2', '0'])
  })

  it('folds a folder away', async function () {
    const toggle = await screen.findByRole('button', {
      name: 'Hide the folders in Courses',
    })
    fireEvent.click(toggle)
    expect(screen.queryByRole('button', { name: 'CS101 (2)' })).to.be.null
  })

  it('creates a subfolder from the menu', async function () {
    const cs101 = await screen.findByRole('button', { name: 'CS101 (2)' })
    fireEvent.click(
      within(cs101.closest('li') as HTMLElement).getByTestId(
        'tag-dropdown-toggle'
      )
    )
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'New folder inside…' })
    )
    const modal = screen.getAllByRole('dialog', { hidden: false })[0]
    within(modal).getByText('in Courses › CS101', { exact: false })
    fireEvent.change(within(modal).getByRole('textbox'), {
      target: { value: 'Week 2' },
    })
    fireEvent.click(within(modal).getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(fetchMock.callHistory.called('/sumitex/folders')).to.be.true)
    const body = JSON.parse(
      fetchMock.callHistory.lastCall('/sumitex/folders')?.options.body as string
    )
    expect(body).to.include({ name: 'Week 2', parentId: 'cs101' })
    await screen.findByRole('button', { name: 'Week 2 (0)' })
  })

  it('moves a nested folder to the top level', async function () {
    const week1 = await screen.findByRole('button', { name: 'Week 1 (1)' })
    fireEvent.click(
      within(week1.closest('li') as HTMLElement).getByTestId(
        'tag-dropdown-toggle'
      )
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move to…' }))
    const modal = screen.getAllByRole('dialog', { hidden: false })[0]
    // It opens where the folder is: up to CS101's parent, then to the top
    fireEvent.click(within(modal).getByRole('button', { name: 'Up a level' }))
    fireEvent.click(within(modal).getByRole('button', { name: 'Up a level' }))
    within(modal).getByText('Moves to Your projects')
    fireEvent.click(within(modal).getByRole('button', { name: 'Move' }))
    await waitFor(
      () => expect(fetchMock.callHistory.called('/sumitex/folders/week1/move')).to.be.true
    )
    await screen.findByRole('button', { name: 'CS101 (1)' })
  })

  it('makes a folder at the top from the panel', async function () {
    fireEvent.click(await screen.findByRole('button', { name: 'New folder' }))
    const modal = screen.getAllByRole('dialog', { hidden: false })[0]
    within(modal).getByRole('heading', { name: 'New folder' })
  })
})

describe('A folder’s menu', function () {
  const person = { id: 'an', name: 'An Le', role: 'editor' as const }
  const openMenu = async (name: string) => {
    const row = await screen.findByRole('button', { name })
    fireEvent.click(
      within(row.closest('li') as HTMLElement).getByTestId('tag-dropdown-toggle')
    )
    return await screen.findByRole('menu')
  }
  const render = async (more: object) => {
    window.metaAttributesCache.set('ol-tags', [
      { ...tags[0], ...more },
      ...tags.slice(1),
    ])
    window.metaAttributesCache.set('ol-ExposedSettings', { isOverleaf: true })
    renderWithProjectListContext(<TagsList />)
    await waitFor(
      () => expect(fetchMock.callHistory.called('/api/project')).to.be.true
    )
  }
  const LINK = '/sumitex/folders/courses/sharing/link'
  const ADD = '/sumitex/folders/courses/sharing/editors-add'
  const sharing = (link: object | null) => ({
    folder: { _id: 'courses', name: 'Courses' },
    people: [],
    link,
    above: { people: 0, link: false, folders: [], editorsAdd: true },
    editorsAdd: true,
    notShared: [],
  })

  beforeEach(function () {
    global.localStorage.clear()
  })
  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('turns the link on, and stays open to show it', async function () {
    fetchMock.post(LINK, { role: 'viewer' })
    fetchMock.get(
      '/sumitex/folders/courses/sharing',
      sharing({ role: 'viewer', path: '/x', url: 'x', people: [] })
    )
    await render({})
    const menu = await openMenu('Courses (2)')
    const link = within(menu).getByRole('menuitemcheckbox', { name: 'Link sharing' })
    expect(link.getAttribute('aria-checked')).to.equal('false')
    // Nobody to add anything yet
    expect(within(menu).queryByRole('menuitemcheckbox', { name: 'Editors can add' })).to.be.null
    fireEvent.click(link)
    await waitFor(() => expect(fetchMock.callHistory.called(LINK)).to.be.true)
    await waitFor(() => expect(link.getAttribute('aria-checked')).to.equal('true'))
    within(menu).getByRole('menuitem', { name: 'Copy link' })
    within(menu).getByRole('menuitemcheckbox', { name: 'Editors can add' })
  })

  it('doesn’t turn the link off at once when people joined with it', async function () {
    fetchMock.post(LINK, 'null')
    await render({
      shared_out: true,
      shared_to: { people: [person], link: 'viewer', joined: 1 },
    })
    const menu = await openMenu('Courses (2)')
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Link sharing' }))
    await waitFor(() => expect(screen.queryByRole('menu')).to.be.null)
    expect(fetchMock.callHistory.called(LINK)).to.be.false
  })

  it('keeps editors from adding', async function () {
    fetchMock.post(ADD, 204)
    await render({ shared_out: true, shared_to: { people: [person], link: null } })
    const menu = await openMenu('Courses (2)')
    const add = within(menu).getByRole('menuitemcheckbox', { name: 'Editors can add' })
    expect(add.getAttribute('aria-checked')).to.equal('true')
    fireEvent.click(add)
    await waitFor(() => expect(fetchMock.callHistory.called(ADD)).to.be.true)
    expect(fetchMock.callHistory.lastCall(ADD)?.options.body).to.equal('{"on":false}')
    expect(add.getAttribute('aria-checked')).to.equal('false')
  })
})
