import BlankProjectModal from './blank-project-modal'
import ExampleProjectModal from './example-project-modal'
import importOverleafModules from '../../../../../macros/import-overleaf-module.macro'
import { JSXElementConstructor, lazy, Suspense, useCallback } from 'react'
import { Nullable } from '../../../../../../types/utils'
import { FullSizeLoadingSpinner } from '@/shared/components/loading-spinner'
import { useLocation } from '@/shared/hooks/use-location'
import { Tag } from '../../../../../../app/src/Features/Tags/types'
import { addProjectsToTag } from '../../util/api' // SumiTeX
import { captureException } from '@/infrastructure/error-reporter' // SumiTeX

const UploadProjectModal = lazy(() => import('./upload-project-modal'))
const ImportDocumentModal = lazy(() => import('./import-document-modal'))

export type NewProjectButtonModalVariant =
  | 'blank_project'
  | 'example_project'
  | 'upload_project'
  | 'import_from_github'
  | 'import_from_gitlab'
  | 'import_from_gitea'
  | 'import_docx'
  | 'import_markdown'

type NewProjectButtonModalProps = {
  modal: Nullable<NewProjectButtonModalVariant>
  onHide: () => void
  initialTags?: Tag[]
}

function NewProjectButtonModal({
  modal,
  onHide,
  initialTags,
}: NewProjectButtonModalProps) {
  const [importProjectFromGithubModalWrapper] = importOverleafModules(
    'importProjectFromGithubModalWrapper'
  )
  const ImportProjectFromGithubModalWrapper: JSXElementConstructor<{
    onHide: () => void
    openProject?: (projectId: string) => void // SumiTeX
  }> = importProjectFromGithubModalWrapper?.import.default
  const [importProjectFromGitlabModalWrapper] = importOverleafModules(
    'importProjectFromGitlabModalWrapper'
  )
  const ImportProjectFromGitlabModalWrapper: JSXElementConstructor<{
    onHide: () => void
    openProject?: (projectId: string) => void // SumiTeX
  }> = importProjectFromGitlabModalWrapper?.import.default
  const [importProjectFromGiteaModalWrapper] = importOverleafModules(
    'importProjectFromGiteaModalWrapper'
  )
  const ImportProjectFromGiteaModalWrapper: JSXElementConstructor<{
    onHide: () => void
    openProject?: (projectId: string) => void // SumiTeX
  }> = importProjectFromGiteaModalWrapper?.import.default

  const location = useLocation()

  // SumiTeX: a project made while a folder is open goes into that folder,
  // whichever way it was made (upload, import), before the editor opens
  const openProject = useCallback(
    async (projectId: string, convertedFrom?: string) => {
      for (const tag of initialTags ?? []) {
        try {
          await addProjectsToTag(tag._id, [projectId])
        } catch (err) {
          captureException(err as Error)
        }
      }

      const url = convertedFrom
        ? `/project/${projectId}?converted-from=${convertedFrom}`
        : `/project/${projectId}`

      location.assign(url)
    },
    [location, initialTags]
  )

  switch (modal) {
    case 'blank_project':
      return <BlankProjectModal onHide={onHide} initialTags={initialTags} />
    case 'example_project':
      return <ExampleProjectModal onHide={onHide} initialTags={initialTags} />
    case 'upload_project':
      return (
        <Suspense fallback={<FullSizeLoadingSpinner delay={500} />}>
          <UploadProjectModal onHide={onHide} openProject={openProject} />
        </Suspense>
      )
    case 'import_docx':
      return (
        <Suspense fallback={<FullSizeLoadingSpinner delay={500} />}>
          <ImportDocumentModal
            type="docx"
            onHide={onHide}
            openProject={openProject}
          />
        </Suspense>
      )
    case 'import_markdown':
      return (
        <Suspense fallback={<FullSizeLoadingSpinner delay={500} />}>
          <ImportDocumentModal
            type="markdown"
            onHide={onHide}
            openProject={openProject}
          />
        </Suspense>
      )
    case 'import_from_github':
      return (
        <ImportProjectFromGithubModalWrapper
          onHide={onHide}
          openProject={openProject} // SumiTeX
        />
      )
    case 'import_from_gitlab':
      return (
        <ImportProjectFromGitlabModalWrapper
          onHide={onHide}
          openProject={openProject} // SumiTeX
        />
      )
    case 'import_from_gitea':
      return (
        <ImportProjectFromGiteaModalWrapper
          onHide={onHide}
          openProject={openProject} // SumiTeX
        />
      )
    default:
      return null
  }
}

export default NewProjectButtonModal
