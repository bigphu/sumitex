import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tag } from '../../../../../../app/src/Features/Tags/types'
import useAsync from '../../../../shared/hooks/use-async'
import { useProjectListContext } from '../../context/project-list-context'
import { useRefWithAutoFocus } from '../../../../shared/hooks/use-ref-with-auto-focus'
import useSelectColor from '../../hooks/use-select-color'
import { createTag } from '../../util/api'
import { MAX_TAG_LENGTH } from '../../util/tag'
import { folderPath } from '@modules/sumitex/frontend/js/folders/folder-tree' // SumiTeX
import { ColorPicker } from '../color-picker/color-picker'
import { debugConsole } from '@/utils/debugging'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLFormGroup from '@/shared/components/ol/ol-form-group'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import OLButton from '@/shared/components/ol/ol-button'
import OLFormControl from '@/shared/components/ol/ol-form-control'
import OLForm from '@/shared/components/ol/ol-form'
import Notification from '@/shared/components/notification'
import { useFeatureFlag } from '@/shared/context/split-test-context'

type CreateTagModalProps = {
  id: string
  show: boolean
  onCreate: (tag: Tag) => void
  onClose: () => void
  disableCustomColor?: boolean
  parentId?: string | null // SumiTeX: create it inside this folder
}

export default function CreateTagModal({
  id,
  show,
  onCreate,
  onClose,
  disableCustomColor,
  parentId = null,
}: CreateTagModalProps) {
  const { tags: ownTags, sharedFolders } = useProjectListContext()
  const tags = useMemo(
    () => [...ownTags, ...sharedFolders], // SumiTeX: also inside a shared one
    [ownTags, sharedFolders]
  )
  const { selectedColor } = useSelectColor()
  const { t } = useTranslation()
  const { isLoading, isError, runAsync, status } = useAsync<Tag>()
  const { autoFocusedRef } = useRefWithAutoFocus<HTMLInputElement>()
  const themed = useFeatureFlag('themed-modals')

  const [tagName, setTagName] = useState<string>()
  const [validationError, setValidationError] = useState<string>()

  const runCreateTag = useCallback(() => {
    if (tagName) {
      runAsync(createTag(tagName, selectedColor, parentId))
        .then(tag => onCreate(tag))
        .catch(debugConsole.error)
    }
  }, [runAsync, tagName, selectedColor, onCreate, parentId])

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault()
      runCreateTag()
    },
    [runCreateTag]
  )

  useEffect(() => {
    if (tagName && tagName.length > MAX_TAG_LENGTH) {
      setValidationError(
        t('tag_name_cannot_exceed_characters', { maxLength: MAX_TAG_LENGTH })
      )
    } else if (
      tagName &&
      // SumiTeX: names need only differ among folders in the same place
      tags.find(
        tag => tag.name === tagName && (tag.parent_id || null) === parentId
      )
    ) {
      setValidationError(t('tag_name_is_already_used', { tagName }))
    } else if (validationError) {
      setValidationError(undefined)
    }
  }, [tagName, tags, t, validationError, parentId])

  if (!show) {
    return null
  }

  return (
    <OLModal
      show
      animation
      onHide={onClose}
      id={id}
      backdrop="static"
      themed={themed}
      className="project-list-modal"
    >
      <OLModalHeader>
        <OLModalTitle>
          {t('create_new_tag')}
          {/* SumiTeX: where it goes */}
          {parentId && (
            <span className="sx-folder-modal-path">
              {' '}
              in {folderPath(tags, parentId)}
            </span>
          )}
        </OLModalTitle>
      </OLModalHeader>

      <OLModalBody>
        <OLForm onSubmit={handleSubmit}>
          <OLFormGroup controlId="create-tag-modal-form">
            <OLFormLabel>{t('new_tag_name')}</OLFormLabel>
            <OLFormControl
              name="new-tag-form-name"
              onChange={e => setTagName(e.target.value)}
              ref={autoFocusedRef}
              required
              type="text"
            />
          </OLFormGroup>
          <OLFormGroup aria-hidden="true">
            <OLFormLabel>{t('tag_color')}</OLFormLabel>:{' '}
            <div>
              <ColorPicker disableCustomColor={disableCustomColor} />
            </div>
          </OLFormGroup>
        </OLForm>
        {validationError && (
          <Notification type="error" content={validationError} />
        )}
        {isError && (
          <Notification
            type="error"
            content={t('generic_something_went_wrong')}
          />
        )}
      </OLModalBody>

      <OLModalFooter>
        <OLButton
          variant="secondary"
          onClick={onClose}
          disabled={status === 'pending'}
        >
          {t('cancel')}
        </OLButton>
        <OLButton
          onClick={() => runCreateTag()}
          variant="primary"
          disabled={
            status === 'pending' || !tagName?.length || !!validationError
          }
          isLoading={isLoading}
          loadingLabel={t('creating')}
        >
          {t('create')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
