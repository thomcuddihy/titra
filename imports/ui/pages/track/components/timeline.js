import './timeline.html'
import './editTimeEntryModal.js'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import { Modal } from 'bootstrap'
import { FlowRouter } from 'meteor/ostrio:flow-router-extra'
import Projects from '../../../../api/projects/projects'
import Timecards from '../../../../api/timecards/timecards'
import { getGlobalSetting, getWeekDays } from '../../../../utils/frontend_helpers'
import {
  dateOnlyFromLocalDate,
  dateOnlyFromUTCDate,
} from '../../../../utils/timecardDate.js'

Template.timeline.onCreated(function timelineCreated() {
  this.subscribe('myprojects', {})
  dayjs.extend(utc)
  const today = dayjs.utc(dateOnlyFromLocalDate(new Date()), 'YYYY-MM-DD')
  this.startDate = new ReactiveVar(today.subtract(2, 'week'))
  this.endDate = new ReactiveVar(today.add(2, 'week'))
  this.dateRange = new ReactiveVar([])
  this.projectList = new ReactiveVar([])
  this.timesheetData = new ReactiveVar([])
  this.periodTimecardsSub = new ReactiveVar()
  this.tcid = new ReactiveVar()
  this.selectedProjectId = new ReactiveVar()
  this.selectedDate = new ReactiveVar()
  this.autorun(() => {
    if (FlowRouter.getQueryParam('date')) {
      this.startDate.set(dayjs.utc(FlowRouter.getQueryParam('date')).startOf('week').subtract(2))
      this.endDate.set(dayjs.utc(FlowRouter.getQueryParam('date')).endOf('week').add(2))
    }
  })
  this.autorun(() => {
    if (this.startDate.get() && this.endDate.get()) {
      this.periodTimecardsSub.set(this.subscribe(
        'periodTimecards',
        {
          startDate: this.startDate.get().toDate(),
          endDate: this.endDate.get().toDate(),
          userId: Meteor.userId(),
        },
      ))
    }
  })
  this.autorun(() => {
    if (this.periodTimecardsSub.get()?.ready()) {
      const timecards = Timecards.find({}).fetch()
      const projects = [...new Set(timecards.map((entry) => entry.projectId))]
      this.projectList.set(projects)
    }
  })
  this.autorun(() => {
    const startDate = this.startDate.get()
    const endDate = this.endDate.get()
    const dateRange = []
    for (let i = startDate; i.isBefore(endDate); i = i.add(1, 'day')) {
      dateRange.push(i.toDate())
    }
    this.dateRange.set(dateRange)
  })
})

Template.timeline.helpers({
  projects() {
    return Projects.find({})
  },
  projectList() {
    return Template.instance().projectList.get()
  },
  weekDays() {
    return getWeekDays(Template.instance().startDate.get())
  },
  dateRange() {
    return Template.instance().dateRange.get()
  },
  formatDate(date) {
    return dayjs.utc(date).format(getGlobalSetting('weekviewDateFormat'))
  },
  dateOnly(date) {
    return dateOnlyFromUTCDate(date)
  },
  getProjectName(projectId) {
    return Projects.findOne({ _id: projectId })?.name
  },
  getTimeEntriesForDateAndProject(date, projectId) {
    return Timecards.find({
      projectId,
      date: {
        $gte: dayjs.utc(date).startOf('day').toDate(),
        $lte: dayjs.utc(date).endOf('day').toDate(),
      },
    })
  },
  getProjectColor(projectId) {
    return Projects.findOne({ _id: projectId })?.color
  },
  highlightToday(date) {
    return dateOnlyFromUTCDate(date) === dateOnlyFromLocalDate(new Date()) ? 'bg-primary' : ''
  },
  tcid: () => Template.instance().tcid,
  selectedDate: () => Template.instance().selectedDate,
  selectedProjectId: () => Template.instance().selectedProjectId,
})
Template.timeline.onRendered(() => {
  const today = dayjs.utc(dateOnlyFromLocalDate(new Date()), 'YYYY-MM-DD')
  document.querySelector(`[data-date-only="${today.format('YYYY-MM-DD')}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
  const templateInstance = Template.instance()
  const scheduleStart = (delay) => {
    Meteor.clearTimeout(templateInstance.startTimer)
    templateInstance.startTimer = Meteor.setTimeout(() => {
      if (templateInstance.timelineClosed) return
      const first = templateInstance.find('tbody tr:first-child')
      if (first) templateInstance.startObserver.observe(first)
    }, delay)
  }
  templateInstance.startObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!templateInstance.timelineClosed && entry.isIntersecting) {
        templateInstance.startDate.set(templateInstance.startDate.get().subtract(1, 'week'))
        templateInstance.startObserver.unobserve(entry.target)
        templateInstance.find('tbody tr:nth-child(2)')?.scrollIntoView()
        scheduleStart(500)
      }
    })
  }, { threshold: 1 })
  templateInstance.endObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!templateInstance.timelineClosed && entry.isIntersecting) {
        templateInstance.endDate.set(templateInstance.endDate.get().add(1, 'week'))
        templateInstance.endObserver.disconnect()
        const last = templateInstance.find('tbody tr:last-child')
        if (last) templateInstance.endObserver.observe(last)
      }
    })
  }, { threshold: 1 })
  const last = templateInstance.find('tbody tr:last-child')
  if (last) templateInstance.endObserver.observe(last)
  scheduleStart(1000)
})

Template.timeline.onDestroyed(function timelineDestroyed() {
  this.timelineClosed = true
  Meteor.clearTimeout(this.startTimer)
  this.startObserver?.disconnect()
  this.endObserver?.disconnect()
})

Template.timeline.events({
  'click .js-add-time-entry-date': (event, templateInstance) => {
    event.preventDefault()
    templateInstance.selectedDate.set(event.currentTarget.dataset.dateOnly)
    templateInstance.selectedProjectId.set()
    templateInstance.tcid.set()
    new Modal(templateInstance.$('#edit-tc-entry-modal')[0], { focus: false }).show()
  },
  'click .js-edit-time-entry': (event, templateInstance) => {
    event.preventDefault()
    templateInstance.tcid.set(event.currentTarget.dataset.tcid)
    templateInstance.selectedDate.set()
    templateInstance.selectedProjectId.set()
    new Modal(templateInstance.$('#edit-tc-entry-modal')[0], { focus: false }).show()
  },
  'click .js-add-time-entry-project': (event, templateInstance) => {
    event.preventDefault()
    templateInstance.selectedDate.set(event.currentTarget.dataset.dateOnly)
    templateInstance.selectedProjectId.set(event.currentTarget.dataset.projectid)
    templateInstance.tcid.set()
    new Modal(templateInstance.$('#edit-tc-entry-modal')[0], { focus: false }).show()
  },
})
