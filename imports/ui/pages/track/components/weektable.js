import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import { weekRange, weekColumns } from './weekRange.js'
import { FlowRouter } from 'meteor/ostrio:flow-router-extra'
import { i18nReady, t } from '../../../../utils/i18n.js'
import './weektable.html'
import './tasksearch'
import Projects from '../../../../api/projects/projects'
import {
  timeInUserUnit, getGlobalSetting, getUserSetting, showToast,
} from '../../../../utils/frontend_helpers'
import { checkHoliday, getHolidays } from '../../../../utils/holiday'
import {
  dateOnlyFromLocalDate,
  dateOnlyToUTCDate,
  getTimecardDateOnly,
} from '../../../../utils/timecardDate.js'

function isHoliday(date) {
  const templateInstance = Template.instance()
  const holidays = templateInstance.holidays.get()
  return checkHoliday(holidays, date)
}

Template.weektable.onCreated(function weekTableCreated() {
  dayjs.extend(utc)
  // A restored userId can precede the DDP login response. An anonymous
  // myprojects subscription also reports ready, so subscribe only after login.
  this.weekAccount = new ReactiveVar(null)
  this.autorun(() => {
    const id = Meteor.userId()
    if (!id || Meteor.loggingIn() || Meteor.user({ fields: { _id: 1 } })?._id !== id) {
      this.weekAccount.set(null)
      return
    }
    const projects = this.subscribe('myprojects', {})
    this.weekAccount.set(projects.ready() ? id : null)
  })

  this.holidays = new ReactiveVar([])
  this.startDate = new ReactiveVar()
  this.endDate = new ReactiveVar()
  this.weekTotal = new ReactiveVar(0)
  this.totalForWeekPerDay = new ReactiveVar([])
  this.weekSaveInFlight = new ReactiveVar(false)
  // Subscription readiness must never replace the date selected in the URL.
  this.autorun(() => {
    const { start, end } = weekRange(FlowRouter.getQueryParam('date'), getUserSetting('startOfWeek'))
    this.startDate.set(start)
    this.endDate.set(end)
  })
  this.autorun(async (computation) => {
    this.holidays.set([])
    if (!this.weekAccount.get()) return
    const years = new Set([this.startDate.get().year(), this.endDate.get().year()])
    const holidays = await Promise.all([...years].map(getHolidays))
    if (!computation.invalidated) this.holidays.set(holidays.flat())
  })
  this.autorun(async (computation) => {
    const range = { startDate: this.startDate.get().toDate(), endDate: this.endDate.get().toDate() }
    this.weekTotal.set(0)
    this.totalForWeekPerDay.set([])
    if (!this.weekAccount.get()) return
    try {
      const [total, daily] = await Promise.all([
        Meteor.callAsync('getWeekTotal', range),
        Meteor.callAsync('getTotalForWeekPerDay', range),
      ])
      if (computation.invalidated) return
      this.weekTotal.set(total || 0)
      this.totalForWeekPerDay.set(daily)
    } catch (error) {
      if (!computation.invalidated) console.error('Week totals unavailable', error.error ?? error.name)
    }
  })
})

Template.weektable.helpers({
  weekDays() {
    return weekColumns(Template.instance().startDate.get(), getGlobalSetting('weekviewDateFormat'))
  },
  projects() {
    if (!Template.instance().weekAccount.get()) return []
    return Projects.find({ $or: [{ archived: { $exists: false } }, { archived: false }] })
  },
  weekAccount() { return Template.instance().weekAccount },
  startDate() { return Template.instance().startDate },
  endDate() { return Template.instance().endDate },
  getTotalForDay(day) {
    for (const element of Template.instance().totalForWeekPerDay.get()) {
      if (dayjs.utc(element._id.date).format('YYYY-MM-DD') === day.dateOnly) { // Ensure consistent timezone usage
        return element.totalForDate !== 0 ? timeInUserUnit(element.totalForDate) : false
      }
    }
    return false
  },
  getWeekTotal: () => Template.instance().weekTotal.get() !== 0 ? timeInUserUnit(Template.instance().weekTotal.get()) : false,
  hasData: () => Template.instance().totalForWeekPerDay.get().length > 0,
  isHoliday(weekday) {
    const start = Template.instance().startDate.get()
    const holiday = isHoliday(start.add(weekday, 'd'))
    if (holiday && holiday.length) {
      return holiday[0].name
    }
    return false
  },
  isTodayClass(weekday) {
    const { dateOnly } = weekday
    return dateOnly === dateOnlyFromLocalDate(new Date()) ? 'text-primary' : ''
  },
})

Template.weektable.events({
  'click .js-previous-week': (event, templateInstance) => {
    event.preventDefault()
    FlowRouter.setQueryParams({ date: templateInstance.startDate.get().subtract(1, 'week').format('YYYY-MM-DD') })
  },
  'click .js-next-week': (event, templateInstance) => {
    event.preventDefault()
    FlowRouter.setQueryParams({ date: templateInstance.startDate.get().add(1, 'week').format('YYYY-MM-DD') })
  },
  'click .js-today': (event) => {
    event.preventDefault()
    const date = dateOnlyFromLocalDate(new Date())
    FlowRouter.setQueryParams({ date })
  },
  'keyup .js-hours': (event, templateInstance) => {
    if (event.keyCode === 13) {
      templateInstance.$('.js-save').click()
    }
  },
  'input .js-hours': (event) => {
    $(event.currentTarget).attr('data-dirty', 'true')
  },
  'change .js-hours': (event) => {
    $(event.currentTarget).attr('data-dirty', 'true')
  },
  'click .js-save': (event, templateInstance) => {
    event.preventDefault()
    if (templateInstance.weekSaveInFlight.get()) {
      return
    }
    const weekArray = []
    const submittedElements = []
    let inputError = false
    templateInstance.$('.js-hours').each((index, element) => {
      if ($(element).attr('data-dirty') !== 'true') {
        return
      }
      const startDate = templateInstance.startDate.get()
      const value = templateInstance.$(element).val()
      if (value) {
        const newTaskInput = templateInstance.$(element.parentElement.parentElement).find('.js-tasksearch-input').val()
        const task = templateInstance.$(element).data('task') ? templateInstance.$(element).data('task') : newTaskInput
        if (!task || task.length === 0) {
          showToast(t('notifications.enter_task'))
          inputError = true
          return
        }
        let hours = Number(value)
        if (getUserSetting('timeunit') === 'd') {
          hours *= (getUserSetting('hoursToDays'))
        }
        if (getUserSetting('timeunit') === 'm') {
          hours /= 60
        }
        const projectId = $(element).data('project-id')
        const dateOnly = startDate
          .add(Number(templateInstance.$(element).data('week-day')), 'day')
          .format('YYYY-MM-DD')
        const date = dateOnlyToUTCDate(dateOnly)
        const existingElement = weekArray
          .findIndex((arrayElement) => arrayElement.projectId === projectId
          && arrayElement.task === task && arrayElement.dateOnly === dateOnly)
        if (existingElement >= 0) {
          weekArray[existingElement].hours += hours
        } else {
          weekArray.push({
            projectId,
            task,
            date,
            dateOnly,
            hours,
          })
        }
        submittedElements.push(element)
      }
    })
    if (weekArray.length > 0 && !inputError) {
      templateInstance.weekSaveInFlight.set(true)
      templateInstance.$('.js-save').prop('disabled', true)
      submittedElements.forEach((element) => {
        $(element).attr('data-dirty', 'saving')
      })
      Meteor.call('upsertWeek', weekArray, (error) => {
        templateInstance.weekSaveInFlight.set(false)
        if (templateInstance.view?.isDestroyed) {
          return
        }
        templateInstance.$('.js-save').prop('disabled', false)
        if (error) {
          console.error(error)
          const message = typeof error.error === 'string'
            && error.error.startsWith('notifications.')
            ? t(error.error)
            : error.reason || error.message || t('notifications.unknown_error')
          showToast(message)
          submittedElements.forEach((element) => {
            if ($(element).attr('data-dirty') === 'saving') {
              $(element).attr('data-dirty', 'true')
            }
          })
        } else {
          submittedElements.forEach((element) => {
            if ($(element).attr('data-dirty') === 'saving') {
              $(element).removeAttr('data-dirty')
            }
          })
          showToast(t('notifications.time_entry_updated'))
          const hasPendingEdits = templateInstance
            .$('.js-hours[data-dirty="true"]').length > 0
          if (!hasPendingEdits) {
            templateInstance.$('.js-tasksearch-input').val('')
            templateInstance.$('.js-tasksearch-input').parent().parent().find('.js-hours')
              .val('')
            $('tr').trigger('save')
            templateInstance.startDate.set(templateInstance.startDate.get().clone())
            templateInstance.weekTotal.set(0)
          }
        }
      })
    }
  },
  'click .js-delete-task': (event, templateInstance) => {
    event.preventDefault()
    const startDateOnly = templateInstance.startDate.get()?.format('YYYY-MM-DD')
    const endDateOnly = templateInstance.endDate.get()?.format('YYYY-MM-DD')
    const startDate = dateOnlyToUTCDate(startDateOnly)
    const endDate = dateOnlyToUTCDate(endDateOnly)
    const projectId = $(event.currentTarget).data('project-id')
    const task = $(event.currentTarget).data('task')
    if (confirm(t('notifications.delete_confirm'))) {
      Meteor.call('deleteTimeCardsForWeek', {
        projectId, task, startDate, endDate, startDateOnly, endDateOnly,
      }, (error) => {
        if (error) {
          console.error(error)
        } else {
          showToast(t('notifications.time_entry_deleted'))
          templateInstance.startDate.set(templateInstance.startDate.get().clone())
          templateInstance.weekTotal.set(0)
        }
      })
    }
  },
})

Template.weektablerow.onCreated(function weektablerowCreated() {
  dayjs.extend(utc)
  this.tempTimeEntries = new ReactiveVar([])
  this.methodTimeEntries = new ReactiveVar([])
  this.reactiveProjectId = new ReactiveVar()
  this.autorun((computation) => {
    if (!this.data.weekAccount.get()) {
      this.methodTimeEntries.set([])
      return
    }
    if (Template.instance().data?.projectId && Template.instance().data?.startDate?.get() && Template.instance().data?.endDate?.get()) {
      this.methodTimeEntries.set([])
      Meteor.call('userTimeCardsForPeriodByProjectByTask', {
        projectId: Template.instance().data.projectId,
        startDate: Template.instance().data.startDate?.get()?.toDate(),
        endDate: Template.instance().data.endDate?.get()?.toDate(),
      }, (error, result) => {
        if (computation.invalidated) return
        if (error) {
          console.error('Week project entries unavailable', error.error ?? error.name)
        } else {
          this.methodTimeEntries.set(result)
        }
      }
      )
    }
  })
  this.autorun(() => {
    if (this.data?.timeEntries) {
      this.tempTimeEntries = this.timeEntries
    }
    this.reactiveProjectId.set(this.data?.projectId)
  })
})
Template.weektablerow.events({
  'click .js-newline': (event, templateInstance) => {
    event.preventDefault()
    const timeEntries = templateInstance.tempTimeEntries?.get() instanceof Array
      ? templateInstance.tempTimeEntries?.get() : []
    if (!timeEntries.find((element) => element._id === '')) {
      timeEntries.push({ _id: '' })
      templateInstance.tempTimeEntries.set(timeEntries)
    }
  },
  'click .js-collapse': (event, templateInstance) => {
    event.preventDefault()
    templateInstance.$(event.currentTarget)
    templateInstance.$(templateInstance.$(event.currentTarget).data('target')).collapse('toggle')
    templateInstance.$(event.currentTarget).children('svg').toggleClass('fa-chevron-right')
    templateInstance.$(event.currentTarget).children('svg').toggleClass('fa-chevron-down')
  },
  'save tr': (event, templateInstance) => {
    event.preventDefault()
    templateInstance.tempTimeEntries.set([])
  },
  'focusout .js-tasksearch-input': (event, templateInstance) => {
    event.preventDefault()
    templateInstance.tempTimeEntries.get()[templateInstance.tempTimeEntries.get().length - 1]
      ._id = templateInstance.$(event.currentTarget).val()
  },
})
Template.weektablerow.helpers({
  getColorForProject(projectId) {
    return Projects.findOne({ _id: projectId })?.color
  },
  weekDays() {
    return weekColumns(Template.instance().data.startDate.get(), getGlobalSetting('weekviewDateFormat'))
  },
  tasks() {
    const sortedResult = Template.instance().methodTimeEntries?.get()
    .map((entry) => ({ _id: entry._id.split('|')[1], entries: entry.entries })).concat(Template.instance().tempTimeEntries.get()).sort((a, b) => a._id.localeCompare(b._id))
    return sortedResult
  },
  getHoursForDay(day, task) {
    if (task.entries && getGlobalSetting('weekviewDateFormat') && i18nReady.get()) {
      const { dateOnly } = day
      const entryForDay = task.entries
        .filter((entry) => getTimecardDateOnly(entry) === dateOnly)
        .reduce(((total, element) => total + element.hours), 0)
      return entryForDay !== 0 ? timeInUserUnit(entryForDay) : ''
    }
    return ''
  },
  getTotalForTask(task) {
    if (task.entries) {
      if (!Meteor.loggingIn() && Meteor.user() && Meteor.user().profile) {
        const total = task.entries
          .reduce((tempTotal, amount) => tempTotal + Number(amount.hours), 0)
        return total !== 0 ? timeInUserUnit(total) : ''
      }
    }
    return ''
  },
  getTotalForDayPerProject(projectId, day) {
    let total = 0
    if (!Meteor.loggingIn() && Meteor.user() && Meteor.user().profile) {
      const { dateOnly } = day
      Template.instance().methodTimeEntries.get().concat(Template.instance().tempTimeEntries.get()).forEach((element) => {
        if (element.entries) {
          total += element.entries.filter((entry) => getTimecardDateOnly(entry) === dateOnly)
            .reduce((tempTotal, current) => tempTotal + Number(current.hours), 0)
        }
      })
      return total !== 0 ? timeInUserUnit(total) : false
    }
    return false
  },
  reactiveProjectId() {
    return Template.instance().reactiveProjectId
  },
  isHoliday: (weekday) => weekday,
})
