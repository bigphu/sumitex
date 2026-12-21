/**
 * What you may do with the open project's files and with the project itself
 * (permissions.ts), as the server says when you join it. Without that, what
 * your role gives.
 */
import { useMemo } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import type { Permission } from './permissions'

export function useProjectPermissions() {
  const { project } = useProjectContext()
  const { write } = usePermissionsContext()
  const list = project?.sumitexPermissions
  return useMemo(() => {
    // Editing stops when the connection is lost, and all changes with it
    const live = write || !list?.includes('edit')
    const change = (item: Permission) =>
      list ? live && list.includes(item) : write
    return {
      upload: change('upload'),
      remove: change('delete'),
      organize: change('organize'),
      download: list ? list.includes('download') : true,
      share: list ? list.includes('share') : false,
    }
  }, [list, write])
}

/**
 * May a viewer change files all the same? (An editor who only views for now,
 * while the connection is bad, may not.)
 */
export const managesFiles = (list: Permission[] | undefined) =>
  Boolean(
    !list?.includes('edit') &&
      list?.some(item => ['upload', 'delete', 'organize'].includes(item))
  )
