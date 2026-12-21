import usePersistedState from '@/shared/hooks/use-persisted-state' // SumiTeX
import {
  cloneDeep,
  concat,
  filter as arrayFilter,
  find,
  flatten,
  uniq,
  uniqBy,
  without,
} from 'lodash'
import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { SharedTo, Tag } from '../../../../../app/src/Features/Tags/types' // SumiTeX: SharedTo
import {
  ClonedProject,
  GetProjectsResponseBody,
  Project,
  Sort,
} from '../../../../../types/project/dashboard/api'
import getMeta from '../../../utils/meta'
import useAsync from '../../../shared/hooks/use-async'
import { getFolders, getProjects } from '../util/api' // SumiTeX: getFolders
import {
  folderProjectIds,
  homeProjectIds,
  parentOf,
} from '@modules/sumitex/frontend/js/folders/folder-tree' // SumiTeX
import {
  isStarred,
  openedAt,
  useDriveVersion,
} from '@modules/sumitex/frontend/js/drive/drive-store' // SumiTeX
import sortProjects from '../util/sort-projects'
import {
  getInitialNavigationState,
  getNavigationState,
  getNavigationUrl,
  migrateLegacyNavigationState,
  NavigationState,
} from '../util/navigation-state'
import {
  isArchivedOrTrashed,
  isDeletableProject,
  isLeavableProject,
} from '../util/project'
import { debugConsole } from '@/utils/debugging'
import { useLocation } from '@/shared/hooks/use-location'

const MAX_PROJECT_PER_PAGE = 20

export type Filter =
  | 'all'
  | 'owned'
  | 'shared'
  | 'archived'
  | 'trashed'
  | 'starred' // SumiTeX: Drive-style views (modules/sumitex drive/)
  | 'recent' // SumiTeX
type FilterMap = {
  [key in Filter]: Partial<Project> | ((project: Project) => boolean) // eslint-disable-line no-unused-vars
}
const filters: FilterMap = {
  all: {
    archived: false,
    trashed: false,
  },
  owned: {
    accessLevel: 'owner',
    archived: false,
    trashed: false,
  },
  // SumiTeX: those shared through a folder too (counted here; the view
  // shows them in their folder, as "Your projects" does its own)
  shared: project => {
    return (
      project.accessLevel !== 'owner' && !project.archived && !project.trashed
    )
  },
  archived: {
    archived: true,
    trashed: false,
  },
  trashed: {
    trashed: true,
  },
  // SumiTeX: your starred projects, and those you've opened, newest first
  starred: project =>
    !isArchivedOrTrashed(project) && isStarred('project', project.id),
  recent: project => !project.trashed && openedAt(project.id) !== undefined,
}

export const UNCATEGORIZED_KEY = 'uncategorized'

export type ProjectListContextValue = {
  addClonedProjectToViewData: (project: ClonedProject) => void
  selectOrUnselectAllProjects: React.Dispatch<React.SetStateAction<boolean>>
  visibleProjects: Project[]
  totalProjectsCount: number
  error: Error | null
  isLoading: ReturnType<typeof useAsync>['isLoading']
  loadProgress: number
  sort: Sort
  setSort: React.Dispatch<React.SetStateAction<Sort>>
  tags: Tag[]
  // SumiTeX: folders others shared with you (never in `tags`, which holds
  // your own), and taking one off your dashboard
  sharedFolders: Tag[]
  removeSharedFolder: (folderId: string) => void
  setFolderSharedOut: (folderId: string, to: SharedTo | null) => void
  // SumiTeX: change what is shown of a folder of yours, before the server has
  patchFolder: (folderId: string, patch: Partial<Tag>) => void
  // SumiTeX: read the folders and projects again
  refreshFolders: () => Promise<void>
  markFolderSeen: (folderId: string) => void // SumiTeX
  newSharedCount: number // SumiTeX: folders shared with you, not opened yet
  untaggedProjectsCount: number
  projectsPerTag: Record<Tag['_id'], Project[]>
  currentFilterProjectsCount: number
  filterProjectsCount: Record<Filter, number> // SumiTeX: counts in the sidebar
  filter: Filter
  selectFilter: (filter: Filter) => void
  selectedTagId?: string | undefined
  selectTag: (tagId: string) => void
  addTag: (tag: Tag) => void
  updateTag: (tagId: string, newTagName: string, newTagColor?: string) => void
  deleteTag: (tagId: string) => void
  moveTagInView: (tagId: string, parentId: string | null) => void // SumiTeX
  updateProjectViewData: (newProjectData: Project) => void
  removeProjectFromView: (project: Project) => void
  addProjectToTagInView: (tagId: string, projectId: string) => void
  removeProjectFromTagInView: (tagId: string, projectId: string) => void
  searchText: string
  setSearchText: React.Dispatch<React.SetStateAction<string>>
  selectedProjects: Project[]
  selectedProjectIds: Set<string>
  setSelectedProjectIds: React.Dispatch<React.SetStateAction<Set<string>>>
  toggleSelectedProject: (projectId: string, selected?: boolean) => void
  hiddenProjectsCount: number
  loadMoreCount: number
  showAllProjects: () => void
  loadMoreProjects: () => void
  hasLeavableProjectsSelected: boolean
  hasDeletableProjectsSelected: boolean
}

export const ProjectListContext = createContext<
  ProjectListContextValue | undefined
>(undefined)

export type NavigationMode = 'filter-projects' | 'redirect-to-filtered-projects'

type ProjectListProviderProps = {
  children: ReactNode
  navigationMode?: NavigationMode
}

export function ProjectListProvider({
  children,
  navigationMode = 'filter-projects',
}: ProjectListProviderProps) {
  const location = useLocation()
  const prefetchedProjectsBlob = getMeta('ol-prefetchedProjectsBlob')
  const [loadedProjects, setLoadedProjects] = useState<Project[]>(
    prefetchedProjectsBlob?.projects ?? []
  )
  const [visibleProjects, setVisibleProjects] = useState<Project[]>([])
  const [maxVisibleProjects, setMaxVisibleProjects] =
    useState(MAX_PROJECT_PER_PAGE)
  const [hiddenProjectsCount, setHiddenProjectsCount] = useState(0)
  const [loadMoreCount, setLoadMoreCount] = useState(0)
  const [loadProgress, setLoadProgress] = useState(
    prefetchedProjectsBlob ? 100 : 20
  )
  const [totalProjectsCount, setTotalProjectsCount] = useState<number>(
    prefetchedProjectsBlob?.totalSize ?? 0
  )
  // SumiTeX: kept between visits, as the layout is (the server sends the
  // projects newest first; a kept order sorts them on the first render)
  const [sort, setSort] = usePersistedState<Sort>('sumitex.dashboard.sort', {
    by: 'lastUpdated',
    order: 'desc',
  })
  const [initialNavigationState] = useState<NavigationState>(() => {
    if (navigationMode !== 'filter-projects') {
      return { type: 'filter', filter: 'all' }
    }
    return getInitialNavigationState()
  })
  const [filter, setFilter] = useState<Filter>(
    initialNavigationState.type === 'filter'
      ? initialNavigationState.filter
      : 'all'
  )
  const prevSortRef = useRef<Sort>({ by: 'lastUpdated', order: 'desc' }) // SumiTeX
  const [selectedTagId, setSelectedTagId] = useState<string | undefined>(
    initialNavigationState.type === 'tag'
      ? initialNavigationState.tag
      : undefined
  )
  const [showCustomPicker, setShowCustomPicker] = useState(false)

  const olTags = getMeta('ol-tags') || []

  const [tags, setTags] = useState<Tag[]>(() =>
    // `tag.name` data may be null for some old users
    olTags
      .filter(tag => !tag.shared) // SumiTeX: your own folders
      .map(tag => ({ ...tag, name: tag.name ?? '' }))
  )
  // SumiTeX: folders shared with you, kept apart from your own
  const [sharedFolders, setSharedFolders] = useState<Tag[]>(() =>
    olTags.filter(tag => tag.shared)
  )
  const removeSharedFolder = useCallback(
    (folderId: string) => {
      const gone = new Set([folderId])
      // and what sits below it, unless shared on its own
      let grew = true
      while (grew) {
        grew = false
        for (const tag of sharedFolders) {
          if (tag.parent_id && gone.has(tag.parent_id) && !gone.has(tag._id)) {
            gone.add(tag._id)
            grew = true
          }
        }
      }
      const kept = sharedFolders.filter(tag => !gone.has(tag._id))
      // Its projects go too, unless another shared folder still holds them
      const stillShared = new Set(kept.flatMap(tag => tag.project_ids ?? []))
      const lost = new Set(
        sharedFolders
          .filter(tag => gone.has(tag._id))
          .flatMap(tag => tag.project_ids ?? [])
          .filter(id => !stillShared.has(id))
      )
      setSharedFolders(kept)
      setLoadedProjects(projects =>
        projects.filter(p => !(p.source === 'folder' && lost.has(p.id)))
      )
    },
    [sharedFolders]
  )
  // SumiTeX: one of your folders became shared, or stopped being
  const setFolderSharedOut = useCallback(
    (folderId: string, to: SharedTo | null) => {
      setTags(tags =>
        tags.map(tag =>
          tag._id === folderId
            ? { ...tag, shared_out: Boolean(to), shared_to: to ?? undefined }
            : tag
        )
      )
    },
    []
  )
  const patchFolder = useCallback((folderId: string, patch: Partial<Tag>) => {
    setTags(tags =>
      tags.map(tag => (tag._id === folderId ? { ...tag, ...patch } : tag))
    )
  }, [])
  const refreshFolders = useCallback(async () => {
    const [folders, data] = await Promise.all([
      getFolders(),
      getProjects({ by: 'lastUpdated', order: 'desc' }),
    ])
    setLoadedProjects(sortProjects(data.projects, sort))
    setTotalProjectsCount(data.totalSize)
    setTags(folders.filter(tag => !tag.shared))
    setSharedFolders(folders.filter(tag => tag.shared))
  }, [sort])
  // SumiTeX: a folder shared with you is "New" until you open it
  const markFolderSeen = useCallback((folderId: string) => {
    setSharedFolders(folders =>
      folders.map(tag =>
        tag._id === folderId && tag.shared
          ? { ...tag, shared: { ...tag.shared, is_new: false } }
          : tag
      )
    )
  }, [])
  const newSharedCount = sharedFolders.filter(tag => tag.shared?.is_new).length

  const driveVersion = useDriveVersion() // SumiTeX

  const [searchText, setSearchText] = useState('')

  const {
    isLoading: loading,
    isIdle,
    error,
    runAsync,
  } = useAsync<GetProjectsResponseBody>({
    status: prefetchedProjectsBlob ? 'resolved' : 'pending',
    data: prefetchedProjectsBlob,
  })
  const isLoading = isIdle ? true : loading

  useEffect(() => {
    if (prefetchedProjectsBlob) return
    setLoadProgress(40)
    runAsync(getProjects({ by: 'lastUpdated', order: 'desc' }))
      .then(data => {
        setLoadedProjects(data.projects)
        setTotalProjectsCount(data.totalSize)
      })
      .catch(debugConsole.error)
      .finally(() => {
        setLoadProgress(100)
      })
  }, [prefetchedProjectsBlob, runAsync])

  useEffect(() => {
    let filteredProjects = [...loadedProjects]

    if (searchText.length) {
      filteredProjects = filteredProjects.filter(project =>
        project.name.toLowerCase().includes(searchText.toLowerCase())
      )
    }

    if (selectedTagId !== undefined) {
      if (selectedTagId === UNCATEGORIZED_KEY) {
        // SumiTeX: in a folder shared with you counts too
        const taggedProjectIds = uniq(
          flatten([...tags, ...sharedFolders].map(tag => tag.project_ids))
        )
        filteredProjects = filteredProjects.filter(
          project =>
            !project.archived &&
            !project.trashed &&
            !taggedProjectIds.includes(project.id)
        )
      } else {
        // SumiTeX: one of your folders, or one shared with you
        const own = tags.find(tag => tag._id === selectedTagId)
        const tag =
          own ?? sharedFolders.find(tag => tag._id === selectedTagId)
        if (tag) {
          // SumiTeX: as in Drive, a folder lists the projects that are in
          // it (its subfolders show as rows above them); a search looks
          // through its subfolders too
          const inFolder = searchText.length
            ? folderProjectIds(own ? tags : sharedFolders, tag._id)
            : new Set(tag.project_ids ?? [])
          filteredProjects = filteredProjects.filter(
            p => !isArchivedOrTrashed(p) && inFolder.has(p.id)
          )
        } else {
          setSelectedTagId(undefined)
        }
      }
    } else {
      filteredProjects = arrayFilter(filteredProjects, filters[filter])
      // SumiTeX: as Drive's My Drive, "Your projects" is the top of your
      // folders: projects that live in a folder are shown in it (a search
      // still finds them all)
      if (filter === 'owned' && !searchText.length) {
        const inFolders = new Set(
          [...tags, ...sharedFolders].flatMap(homeProjectIds)
        )
        filteredProjects = filteredProjects.filter(p => !inFolders.has(p.id))
      }
      // and "Shared with you" the top of the folders shared with you
      if (filter === 'shared' && !searchText.length) {
        filteredProjects = filteredProjects.filter(p => p.source !== 'folder')
      }
    }

    if (prevSortRef.current !== sort) {
      filteredProjects = sortProjects(filteredProjects, sort)
      const loadedProjectsSorted = sortProjects(loadedProjects, sort)
      setLoadedProjects(loadedProjectsSorted)
    }

    // SumiTeX: Recent is in the order you opened them
    if (filter === 'recent' && selectedTagId === undefined) {
      filteredProjects = [...filteredProjects].sort((a, b) =>
        (openedAt(b.id) ?? '').localeCompare(openedAt(a.id) ?? '')
      )
    }

    if (filteredProjects.length > maxVisibleProjects) {
      const visibleFilteredProjects = filteredProjects.slice(
        0,
        maxVisibleProjects
      )

      const hiddenFilteredProjectsCount =
        filteredProjects.slice(maxVisibleProjects).length

      setVisibleProjects(visibleFilteredProjects)
      setHiddenProjectsCount(hiddenFilteredProjectsCount)

      if (hiddenFilteredProjectsCount > MAX_PROJECT_PER_PAGE) {
        setLoadMoreCount(MAX_PROJECT_PER_PAGE)
      } else {
        setLoadMoreCount(hiddenFilteredProjectsCount)
      }
    } else {
      setVisibleProjects(filteredProjects)
      setLoadMoreCount(0)
      setHiddenProjectsCount(0)
    }
  }, [
    loadedProjects,
    maxVisibleProjects,
    tags,
    sharedFolders,
    filter,
    setFilter,
    selectedTagId,
    setSelectedTagId,
    searchText,
    sort,
    driveVersion, // SumiTeX: stars and recent opens
  ])

  useEffect(() => {
    prevSortRef.current = sort
  }, [sort])

  useEffect(() => {
    if (navigationMode !== 'filter-projects') return
    const handlePopState = () => {
      const navigationState = getNavigationState(window.location.pathname)
      if (navigationState.type === 'tag') {
        setFilter('all')
        setSelectedTagId(navigationState.tag)
      } else {
        setFilter(navigationState.filter)
        setSelectedTagId(undefined)
      }
      setSelectedProjectIds(new Set<string>())
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [navigationMode])

  // Temporary: migrate the legacy local-storage navigation state to the URL on
  // first load. Safe to remove around September 2026 (see navigation-state.ts).
  // Only in 'filter-projects' mode: migrateLegacyNavigationState() clears the
  // stored state unconditionally, so running it on the library page would wipe
  // the dashboard's remembered filter before the migration could apply it.
  useEffect(() => {
    if (navigationMode !== 'filter-projects') return
    migrateLegacyNavigationState()
  }, [navigationMode])

  const showAllProjects = useCallback(() => {
    setLoadMoreCount(0)
    setHiddenProjectsCount(0)
    setMaxVisibleProjects(maxVisibleProjects + hiddenProjectsCount)
  }, [hiddenProjectsCount, maxVisibleProjects])

  const loadMoreProjects = useCallback(() => {
    setMaxVisibleProjects(maxVisibleProjects + loadMoreCount)
  }, [maxVisibleProjects, loadMoreCount])

  const [selectedProjectIds, setSelectedProjectIds] = useState(
    () => new Set<string>()
  )

  const toggleSelectedProject = useCallback(
    (projectId: string, selected?: boolean) => {
      setSelectedProjectIds(prevSelectedProjectIds => {
        const selectedProjectIds = new Set(prevSelectedProjectIds)
        if (selected === true) {
          selectedProjectIds.add(projectId)
        } else if (selected === false) {
          selectedProjectIds.delete(projectId)
        } else if (selectedProjectIds.has(projectId)) {
          selectedProjectIds.delete(projectId)
        } else {
          selectedProjectIds.add(projectId)
        }
        return selectedProjectIds
      })
    },
    []
  )

  const selectedProjects = useMemo(() => {
    return visibleProjects.filter(project => selectedProjectIds.has(project.id))
  }, [selectedProjectIds, visibleProjects])

  const selectOrUnselectAllProjects = useCallback(
    (checked: any) => {
      setSelectedProjectIds(prevSelectedProjectIds => {
        const selectedProjectIds = new Set(prevSelectedProjectIds)
        for (const project of visibleProjects) {
          if (checked) {
            selectedProjectIds.add(project.id)
          } else {
            selectedProjectIds.delete(project.id)
          }
        }
        return selectedProjectIds
      })
    },
    [visibleProjects]
  )

  const untaggedProjectsCount = useMemo(() => {
    const taggedProjectIds = uniq(
      flatten([...tags, ...sharedFolders].map(tag => tag.project_ids)) // SumiTeX
    )
    return loadedProjects.filter(
      project =>
        !project.archived &&
        !project.trashed &&
        !taggedProjectIds.includes(project.id)
    ).length
  }, [tags, sharedFolders, loadedProjects])

  const projectsPerTag = useMemo(() => {
    return tags.reduce<Record<Tag['_id'], Project[]>>((prev, curTag) => {
      // SumiTeX: counted with the projects in its subfolders
      const inFolder = folderProjectIds(tags, curTag._id)
      const tagProjects = loadedProjects.filter(p => {
        return !isArchivedOrTrashed(p) && inFolder.has(p.id)
      })
      return { ...prev, [curTag._id]: tagProjects }
    }, {})
  }, [tags, loadedProjects])

  // How many projects the current filter matches, ignoring the search text.
  // `visibleProjects` can't answer "is this view empty?" on its own, because it
  // is also narrowed by the search text (which persists across filter changes)
  // and by pagination. Callers need the distinction to tell an empty view apart
  // from a search that matched nothing.
  const currentFilterProjectsCount = useMemo(
    () => arrayFilter(loadedProjects, filters[filter]).length,
    [loadedProjects, filter]
  )

  // SumiTeX: how many projects each view holds, for the sidebar (with the
  // projects in its folders); Starred counts the folders starred too
  const filterProjectsCount = useMemo(() => {
    const counts = Object.fromEntries(
      (Object.keys(filters) as Filter[]).map(name => [
        name,
        arrayFilter(loadedProjects, filters[name]).length,
      ])
    ) as Record<Filter, number>
    // What others put in your folders is found there, not under "Shared"
    const inMine = new Set(tags.flatMap(homeProjectIds))
    counts.shared = arrayFilter(loadedProjects, filters.shared).filter(
      project => !(project.source === 'folder' && inMine.has(project.id))
    ).length
    counts.starred += [...tags, ...sharedFolders].filter(tag =>
      isStarred('folder', tag._id)
    ).length
    return counts
  }, [loadedProjects, tags, sharedFolders, driveVersion]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectFilter = useCallback(
    (filter: Filter) => {
      const url = getNavigationUrl({ type: 'filter', filter })
      if (navigationMode === 'redirect-to-filtered-projects') {
        location.assign(url)
        return
      }
      setFilter(filter)
      setSelectedTagId(undefined)
      const selected = false
      selectOrUnselectAllProjects(selected)
      window.history.pushState(null, '', url)
    },
    [
      navigationMode,
      location,
      selectOrUnselectAllProjects,
      setFilter,
      setSelectedTagId,
    ]
  )

  const selectTag = useCallback(
    (tagId: string) => {
      const url = getNavigationUrl({ type: 'tag', tag: tagId })
      if (navigationMode === 'redirect-to-filtered-projects') {
        location.assign(url)
        return
      }
      setFilter('all')
      setSelectedTagId(tagId)
      window.history.pushState(null, '', url)
    },
    [navigationMode, location, setSelectedTagId, setFilter]
  )

  const addTag = useCallback((tag: Tag) => {
    // SumiTeX: made in a folder shared with you, it is its owner's
    const set = tag.shared ? setSharedFolders : setTags
    set(tags => uniqBy(concat(tags, [tag]), '_id'))
  }, [])

  const updateTag = useCallback(
    (tagId: string, newTagName: string, newTagColor?: string) => {
      const rename = (tags: Tag[]) => {
        const newTags = cloneDeep(tags)
        const tag = find(newTags, ['_id', tagId])
        if (tag) {
          tag.name = newTagName
          tag.color = newTagColor
        }
        return newTags
      }
      setTags(rename)
      setSharedFolders(rename) // SumiTeX: one you made in a shared folder
    },
    []
  )

  const deleteTag = useCallback(
    (tagId: string | null) => {
      setSharedFolders(tags => tags.filter(tag => tag._id !== tagId)) // SumiTeX
      setTags(tags => {
        // SumiTeX: the folders inside move up a level, as on the server
        const deleted = tags.find(tag => tag._id === tagId)
        const up = deleted ? parentOf(tags, deleted) : null
        return tags
          .filter(tag => tag._id !== tagId)
          .map(tag =>
            tag.parent_id === tagId ? { ...tag, parent_id: up } : tag
          )
      })
    },
    [setTags]
  )

  // SumiTeX: a folder moved inside another, or to the top
  const moveTagInView = useCallback(
    (tagId: string, parentId: string | null) => {
      setTags(tags =>
        tags.map(tag =>
          tag._id === tagId ? { ...tag, parent_id: parentId } : tag
        )
      )
    },
    [setTags]
  )

  // SumiTeX: as the server does (folders/folder-rules.mjs): your own
  // project moves into the folder, out of the one it lived in; someone
  // else's gets a shortcut there
  // A project not listed yet is one just made (a copy), so it is yours
  const ownsProject = useCallback(
    (projectId: string) => {
      const project = loadedProjects.find(project => project.id === projectId)
      return project ? project.accessLevel === 'owner' : true
    },
    [loadedProjects]
  )

  const addProjectToTagInView = useCallback(
    (tagId: string, projectId: string) => {
      const own = ownsProject(projectId)
      const place = (tags: Tag[]) =>
        tags.map(tag => {
          const ids = tag.project_ids || []
          const shortcuts = tag.shortcut_ids || []
          if (tag._id === tagId) {
            const livesHere = ids.includes(projectId) && !shortcuts.includes(projectId)
            return {
              ...tag,
              project_ids: uniq([...ids, projectId]),
              shortcut_ids:
                own || livesHere
                  ? without(shortcuts, projectId)
                  : uniq([...shortcuts, projectId]),
            }
          }
          // It lived in another folder: it has moved out
          if (own && ids.includes(projectId) && !shortcuts.includes(projectId)) {
            return { ...tag, project_ids: without(ids, projectId) }
          }
          return tag
        })
      setTags(place)
      // Only your own go in and out of folders shared with you
      if (own) setSharedFolders(place)
    },
    [setTags, ownsProject]
  )

  const removeProjectFromTagInView = useCallback(
    (tagId: string, projectId: string) => {
      const takeOut = (tags: Tag[]) =>
        tags.map(tag =>
          tag._id === tagId
            ? {
                ...tag,
                project_ids: without(tag.project_ids || [], projectId),
                shortcut_ids: without(tag.shortcut_ids || [], projectId),
              }
            : tag
        )
      setTags(takeOut)
      if (ownsProject(projectId)) setSharedFolders(takeOut)
    },
    [setTags, ownsProject]
  )

  const addClonedProjectToViewData = useCallback(
    (project: ClonedProject) => {
      // clone API not using camelCase and does not return all data

      const owner = {
        id: project.owner?._id,
        email: project.owner?.email,
        firstName: project.owner?.first_name,
        lastName: project.owner?.last_name,
      }

      const clonedProject: Project = {
        ...project,
        id: project.project_id,
        owner,
        lastUpdatedBy: owner,
        source: 'owner',
        trashed: false,
        archived: false,
        accessLevel: 'owner',
      }

      setLoadedProjects(loadedProjects => {
        return sortProjects([...loadedProjects, clonedProject], sort)
      })
    },
    [sort]
  )

  const updateProjectViewData = useCallback((newProjectData: Project) => {
    setLoadedProjects(loadedProjects => {
      return loadedProjects.map(p =>
        p.id === newProjectData.id ? { ...newProjectData } : p
      )
    })
  }, [])

  const removeProjectFromView = useCallback((project: Project) => {
    setLoadedProjects(loadedProjects => {
      return loadedProjects.filter(p => p.id !== project.id)
    })
  }, [])

  const hasLeavableProjectsSelected = useMemo(
    () => selectedProjects.some(isLeavableProject),
    [selectedProjects]
  )

  const hasDeletableProjectsSelected = useMemo(
    () => selectedProjects.some(isDeletableProject),
    [selectedProjects]
  )

  const value = useMemo<ProjectListContextValue>(
    () => ({
      addTag,
      addClonedProjectToViewData,
      addProjectToTagInView,
      deleteTag,
      moveTagInView,
      error,
      filter,
      hasLeavableProjectsSelected,
      hasDeletableProjectsSelected,
      hiddenProjectsCount,
      isLoading,
      loadMoreCount,
      loadMoreProjects,
      loadProgress,
      removeProjectFromTagInView,
      removeProjectFromView,
      selectedTagId,
      selectFilter,
      selectedProjects,
      selectedProjectIds,
      selectOrUnselectAllProjects,
      selectTag,
      searchText,
      setSearchText,
      setSelectedProjectIds,
      setShowCustomPicker,
      setSort,
      showAllProjects,
      showCustomPicker,
      sort,
      tags,
      sharedFolders,
      removeSharedFolder,
      setFolderSharedOut,
      patchFolder,
      refreshFolders,
      markFolderSeen,
      newSharedCount,
      toggleSelectedProject,
      totalProjectsCount,
      untaggedProjectsCount,
      updateProjectViewData,
      updateTag,
      projectsPerTag,
      currentFilterProjectsCount,
      filterProjectsCount,
      visibleProjects,
    }),
    [
      addTag,
      addClonedProjectToViewData,
      addProjectToTagInView,
      deleteTag,
      moveTagInView,
      error,
      filter,
      hasLeavableProjectsSelected,
      hasDeletableProjectsSelected,
      hiddenProjectsCount,
      isLoading,
      loadMoreCount,
      loadMoreProjects,
      loadProgress,
      removeProjectFromTagInView,
      removeProjectFromView,
      selectedTagId,
      selectFilter,
      selectedProjectIds,
      selectedProjects,
      selectOrUnselectAllProjects,
      selectTag,
      searchText,
      setSearchText,
      setSelectedProjectIds,
      setShowCustomPicker,
      setSort,
      showAllProjects,
      showCustomPicker,
      sort,
      tags,
      sharedFolders,
      removeSharedFolder,
      setFolderSharedOut,
      patchFolder,
      refreshFolders,
      markFolderSeen,
      newSharedCount,
      toggleSelectedProject,
      totalProjectsCount,
      untaggedProjectsCount,
      updateProjectViewData,
      updateTag,
      projectsPerTag,
      currentFilterProjectsCount,
      filterProjectsCount,
      visibleProjects,
    ]
  )

  return (
    <ProjectListContext.Provider value={value}>
      {children}
    </ProjectListContext.Provider>
  )
}

export function useProjectListContext() {
  const context = useContext(ProjectListContext)
  if (!context) {
    throw new Error(
      'ProjectListContext is only available inside ProjectListProvider'
    )
  }
  return context
}
