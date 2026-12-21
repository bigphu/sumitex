import { expect } from 'chai'
import sinon from 'sinon'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import SharePopup, {
  type ShareEntry,
  type ShareSource,
} from '../../../frontend/js/sharing/share-popup'
import {
  PERMISSIONS,
  ROLE_PERMISSIONS,
} from '../../../frontend/js/sharing/permissions'

const BOB: ShareEntry = {
  id: 'bob',
  name: 'Bob Tran',
  email: 'bob@example.com',
  permissions: ROLE_PERMISSIONS.editor,
}
const CHI: ShareEntry = {
  id: 'chi',
  name: 'Chi Pham',
  email: 'chi@example.com',
  permissions: ROLE_PERMISSIONS.viewer,
  via: 'link',
}

const make = (over: Partial<ShareSource> = {}): ShareSource => ({
  name: 'Teaching',
  ready: true,
  canShare: true,
  owner: { name: 'Ann Le', email: 'ann@example.com', isYou: true },
  people: [BOB, CHI],
  mine: PERMISSIONS,
  roles: ['viewer', 'reviewer', 'editor'],
  shown: PERMISSIONS,
  add: sinon.stub().resolves({ text: 'Shared with 1 person', left: [] }),
  setRole: sinon.stub().resolves(),
  setPermissions: sinon.stub().resolves(),
  remove: sinon.stub().resolves({}),
  link: null,
  ...over,
})
const show = (source: ShareSource) =>
  render(
    <SplitTestProvider>
      <SharePopup source={source} onClose={() => {}} />
    </SplitTestProvider>
  )
const manage = () =>
  fireEvent.click(screen.getByRole('tab', { name: /Manage access/ }))

describe('<SharePopup />', function () {
  it('lets people in on one tab, and shows who has access on the other', function () {
    show(make())
    screen.getByRole('textbox', { name: /Email addresses/ })
    screen.getByText('Shared with Bob Tran and Chi Pham')
    expect(screen.queryByText('Owner')).to.equal(null)
    manage()
    screen.getByText('Owner')
    screen.getByText(/joined by the link/)
    expect(screen.queryByRole('textbox')).to.equal(null)
  })

  it('opens someone’s page, saves a switch, and goes back', async function () {
    const source = make()
    show(source)
    manage()
    fireEvent.click(screen.getByRole('button', { name: /Bob Tran/ }))
    expect(
      screen.getByRole('button', { name: 'Editor' }).getAttribute('aria-pressed')
    ).to.equal('true')
    fireEvent.click(screen.getByRole('switch', { name: /Delete files/ }))
    expect(source.setPermissions).to.have.been.calledWith(
      BOB,
      ROLE_PERMISSIONS.editor.filter(item => item !== 'delete')
    )
    await within(screen.getByRole('status')).findByText('Saved')
    fireEvent.click(screen.getByRole('button', { name: /Back to everyone/ }))
    expect(document.activeElement).to.equal(
      screen.getByRole('button', { name: /Bob Tran/ })
    )
  })

  it('says what went wrong, not "Saved"', async function () {
    show(make({ setRole: sinon.stub().rejects(new Error('No more editors')) }))
    manage()
    fireEvent.click(screen.getByRole('button', { name: /Bob Tran/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Viewer' }))
    expect((await screen.findByRole('alert')).textContent).to.equal('No more editors')
    expect(screen.getByRole('status').textContent).to.equal('')
  })

  it('offers Undo after removing someone', async function () {
    const undo = sinon.stub().resolves()
    show(make({ remove: sinon.stub().resolves({ text: 'Removed Bob Tran', undo }) }))
    manage()
    fireEvent.click(screen.getByRole('button', { name: /Bob Tran/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove access' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(undo).to.have.been.calledOnce)
    await screen.findByText('Undone')
  })

  it('keeps the addresses that did not work', async function () {
    show(
      make({
        add: sinon.stub().resolves({
          text: 'Shared with 1 person',
          left: ['nobody@example.com'],
          problem: 'No account for nobody@example.com.',
        }),
      })
    )
    const field = screen.getByRole('textbox') as HTMLInputElement
    fireEvent.change(field, { target: { value: 'chi@example.com, nobody@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    await screen.findByText('No account for nobody@example.com.')
    expect(field.value).to.equal('nobody@example.com')
  })

  it('gives no more than you have, and leaves alone who has more', function () {
    show(
      make({
        mine: ['review', 'download', 'share'],
        people: [{ ...BOB, locked: true }, { ...CHI, via: undefined }],
      })
    )
    manage()
    expect(screen.queryByRole('button', { name: /Bob Tran/ })).to.equal(null)
    fireEvent.click(screen.getByRole('button', { name: /Chi Pham/ }))
    const off = (role: string, name: string | RegExp) =>
      (screen.getByRole(role, { name }) as HTMLButtonElement).disabled
    expect(off('button', 'Editor')).to.equal(true)
    expect(off('button', 'Reviewer')).to.equal(false)
    expect(off('switch', /Delete files/)).to.equal(true)
  })

  it('only shows who is in it to those who can’t share', function () {
    show(
      make({
        canShare: false,
        notice: 'Only the owner can change this.',
        people: [{ ...BOB, locked: true }],
      })
    )
    expect(screen.queryByRole('tab')).to.equal(null)
    screen.getByText('Only the owner can change this.')
    screen.getByText('Bob Tran')
  })
})
