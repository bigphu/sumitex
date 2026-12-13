import classNames from 'classnames'
import { useProjectListContext } from '../context/project-list-context'
import { useTranslation } from 'react-i18next'
import UserNotifications from './notifications/user-notifications'
import NavigationDropdown from './dropdown/navigation-dropdown'
import SortByDropdown from './dropdown/sort-by-dropdown'
import DashApiError from '@/features/project-list/components/dash-api-error'
import getMeta from '@/utils/meta'
import DefaultNavbar from '@/shared/components/navbar/default-navbar'
import Footer from '@/shared/components/footer/footer'
import SidebarDsNav from '@/features/project-list/components/sidebar/sidebar-ds-nav'
import SystemMessages from '@/shared/components/system-messages'
import overleafLogo from '@/shared/svgs/overleaf-a-ds-solution-mallard.svg'
import overleafLogoDark from '@/shared/svgs/overleaf-a-ds-solution-mallard-dark.svg'
import CookieBanner from '@/shared/components/cookie-banner'
import NoProjects from '@/features/project-list/components/no-projects'
import { useActiveOverallTheme } from '@/shared/hooks/use-active-overall-theme'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import GuideWelcome from '@modules/sumitex/frontend/js/guide/guide-welcome' // SumiTeX
import DriveView from '@modules/sumitex/frontend/js/drive/drive-view' // SumiTeX

export function ProjectListDsNav() {
  const navbarProps = getMeta('ol-navbar')
  const footerProps = getMeta('ol-footer')
  const { error, filter, selectedTagId, currentFilterProjectsCount } =
    useProjectListContext()
  const activeOverallTheme = useActiveOverallTheme()
  const isSharedWorkspaceEnabled = useFeatureFlag('shared-workspace')

  const showTrashHeader = filter === 'trashed'
  const showNewProjectButton =
    filter !== 'shared' && filter !== 'archived' && filter !== 'trashed'

  return (
    <div
      className={classNames('project-ds-nav-page', 'website-redesign', {
        'ds-nav-hides-top-navbar': showTrashHeader,
      })}
    >
      <SystemMessages />
      <DefaultNavbar
        {...navbarProps}
        customLogo={
          activeOverallTheme === 'dark'
            ? navbarProps.customLogoDark
            : navbarProps.customLogo
        }
        overleafLogo={
          activeOverallTheme === 'dark' ? overleafLogoDark : overleafLogo
        }
        showCloseIcon
      />
      <div className="project-list-wrapper">
        <SidebarDsNav activePage="projects" />
        <div className="project-ds-nav-content-and-messages">
          <div className="project-ds-nav-content">
            <div className="project-ds-nav-main">
              {error ? <DashApiError /> : ''}
              <UserNotifications />
              <main aria-labelledby="main-content">
                {/* SumiTeX: the main area as Google Drive manages files
                    (modules/sumitex drive/), in place of the title, tools
                    and project table */}
                <GuideWelcome />
                {isSharedWorkspaceEnabled &&
                selectedTagId === undefined &&
                currentFilterProjectsCount === 0 ? (
                  <>
                    <ProjectsToolbarMobile />
                    <NoProjects
                      activeSection={filter}
                      showNewProjectButton={showNewProjectButton}
                    />
                  </>
                ) : (
                  <DriveView />
                )}
              </main>
            </div>
            <Footer {...footerProps} />
          </div>
          <CookieBanner />
        </div>
      </div>
    </div>
  )
}

function ProjectsToolbarMobile() {
  const { t } = useTranslation()

  return (
    <div className="mt-1 d-md-none">
      <div
        role="toolbar"
        className="projects-toolbar"
        aria-label={t('projects')}
      >
        <NavigationDropdown activePage="projects" />
        <SortByDropdown />
      </div>
    </div>
  )
}
