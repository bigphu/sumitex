import { useTranslation } from 'react-i18next'
import classNames from 'classnames'
import {
  Filter,
  useProjectListContext,
} from '../../context/project-list-context'
import TagsList from './tags-list'
import ProjectsFilterMenu from '../projects-filter-menu'
import {
  Archive,
  ClockCounterClockwise,
  FolderUser,
  House,
  Star,
  Users,
} from '@phosphor-icons/react' // SumiTeX: an icon for each view
import { useSidebarDrop } from '@modules/sumitex/frontend/js/drive/use-drive-moves' // SumiTeX
import { ActivePage } from '../../util/navigation-state'

type SidebarFilterProps = {
  filter: Filter
  text: React.ReactNode
  activePage: ActivePage
  icon?: React.ReactNode
}

export function SidebarFilter({
  filter,
  text,
  icon,
  activePage,
}: SidebarFilterProps) {
  const { selectFilter, filterProjectsCount, newSharedCount } =
    useProjectListContext()
  // SumiTeX: the view's size (not Recent's); "Your projects" takes drops
  const count = filter === 'recent' ? undefined : filterProjectsCount?.[filter]
  const drop = useSidebarDrop(filter)

  return (
    <ProjectsFilterMenu filter={filter} activePage={activePage}>
      {isActive => (
        <li
          className={classNames(isActive ? 'active' : '', {
            'sx-drop': drop.over,
          })}
          {...drop.props}
        >
          <button
            className={classNames('sidebar-filter-button', {
              'sidebar-filter-button-with-icon': !!icon,
            })}
            type="button"
            onClick={() => selectFilter(filter)}
          >
            {icon && <span className="icon">{icon}</span>}
            <span className="sx-view-label">{text}</span>
            {/* SumiTeX: folders shared with you that you haven't opened */}
            {filter === 'shared' && newSharedCount > 0 && (
              <span
                className="sx-new-dot"
                role="img"
                aria-label={`${newSharedCount} new`}
                title={`${newSharedCount} new`}
              />
            )}
            {/* SumiTeX: the view's size, as the folders show theirs */}
            {count !== undefined && (
              <span className="sx-folder-count" aria-hidden="true">
                {count}
              </span>
            )}
          </button>
        </li>
      )}
    </ProjectsFilterMenu>
  )
}

export default function SidebarFilters({
  activePage,
}: {
  activePage: ActivePage
}) {
  const { t } = useTranslation()
  return (
    <ul className="list-unstyled project-list-filters">
      {/* SumiTeX: Drive's views */}
      <SidebarFilter
        activePage={activePage}
        filter="all"
        text="Home"
        icon={<House size={20} />}
      />
      <SidebarFilter
        activePage={activePage}
        filter="owned"
        text={t('your_projects')}
        icon={<FolderUser size={20} />}
      />
      <SidebarFilter
        activePage={activePage}
        filter="shared"
        text={t('shared_with_you')}
        icon={<Users size={20} />}
      />
      <SidebarFilter
        activePage={activePage}
        filter="recent"
        text="Recent"
        icon={<ClockCounterClockwise size={20} />}
      />
      <SidebarFilter
        activePage={activePage}
        filter="starred"
        text="Starred"
        icon={<Star size={20} />}
      />
      <SidebarFilter
        activePage={activePage}
        filter="archived"
        text="Archived" // SumiTeX: as its page title
        icon={<Archive size={20} />}
      />
      <li aria-hidden="true">
        <hr />
      </li>
      <TagsList />
    </ul>
  )
}
