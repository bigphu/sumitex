import { expect } from 'chai'
import { act, render, screen } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { SocketIOMock } from '@/ide/connection/SocketIoShim'
import { ConnectionContext } from '@/features/ide-react/context/connection-context'
import { EditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import { IdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { PermissionsContext } from '@/features/ide-react/context/permissions-context'
import { ProjectContext } from '@/shared/context/project-context'
import { UserContext } from '@/shared/context/user-context'
import { TrackChangesStateProvider } from '@/features/review-panel/context/track-changes-state-context'

type Value<T extends React.Context<any>> = NonNullable<
  ComponentProps<T['Provider']>['value']
>
type State = false | Record<string, boolean>

// Only what the provider reads of each context
const part = <T extends React.Context<any>>(value: object) => value as Value<T>

/** The editor of someone with this level, in a project with this state */
function Editor({
  socket,
  level,
  stored,
  userId,
}: {
  socket: SocketIOMock
  level: string
  stored: State
  userId: string | null
}) {
  const [project, setProject] = useState({ trackChangesState: stored })
  const [want, setWantTrackChanges] = useState(false)
  return (
    <ConnectionContext.Provider
      value={part<typeof ConnectionContext>({ socket })}
    >
      <IdeReactContext.Provider
        value={part<typeof IdeReactContext>({ permissionsLevel: level })}
      >
        <PermissionsContext.Provider
          value={part<typeof PermissionsContext>({ write: level !== 'review' })}
        >
          <UserContext.Provider value={part<typeof UserContext>({ id: userId })}>
            <ProjectContext.Provider
              value={part<typeof ProjectContext>({
                projectId: 'project',
                project,
                updateProject: setProject,
                features: { trackChanges: true },
              })}
            >
              <EditorPropertiesContext.Provider
                value={part<typeof EditorPropertiesContext>({
                  setWantTrackChanges,
                })}
              >
                <TrackChangesStateProvider>
                  {want ? 'tracked' : 'direct'}
                </TrackChangesStateProvider>
              </EditorPropertiesContext.Provider>
            </ProjectContext.Provider>
          </UserContext.Provider>
        </PermissionsContext.Provider>
      </IdeReactContext.Provider>
    </ConnectionContext.Provider>
  )
}

const open = (level: string, stored: State, userId: string | null = 'bob') => {
  const socket = new SocketIOMock()
  const at = (now: string) => (
    <Editor socket={socket} level={now} stored={stored} userId={userId} />
  )
  const { rerender } = render(at(level))
  return {
    setLevel: (now: string) => rerender(at(now)),
    toggled: (state: State) =>
      act(() => socket.emitToClient('toggle-track-changes', state)),
  }
}

describe('track changes for reviewers', function () {
  it('is on for a reviewer the project state does not name', function () {
    open('review', false)
    screen.getByText('tracked')
  })

  it('is on for a reviewer without an account', function () {
    open('review', { ann: true }, null)
    screen.getByText('tracked')
  })

  it('stays on when the project state is replaced', function () {
    const { toggled } = open('review', { bob: true })
    toggled({ ann: true })
    screen.getByText('tracked')
    toggled({ bob: false })
    screen.getByText('tracked')
  })

  it('follows a role changed while the project is open', function () {
    const { setLevel } = open('readAndWrite', {})
    screen.getByText('direct')
    setLevel('review')
    screen.getByText('tracked')
    setLevel('readAndWrite')
    screen.getByText('direct')
  })

  it('is still an editor’s own choice', function () {
    const { toggled } = open('readAndWrite', { ann: true })
    screen.getByText('direct')
    toggled({ ann: true, bob: true })
    screen.getByText('tracked')
    toggled({ ann: true, bob: false })
    expect(screen.queryByText('tracked')).to.equal(null)
  })
})
