import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import { Tracker } from 'meteor/tracker'
import { Template } from 'meteor/templating'
import { Modal } from 'bootstrap'
import { FlowRouter } from 'meteor/ostrio:flow-router-extra'
import hex2rgba from '../../../../utils/hex2rgba.js'
import Timecards from '../../../../api/timecards/timecards.js'
import Projects from '../../../../api/projects/projects.js'
import './calendar.html'
import './editTimeEntryModal.js'
import 'fullcalendar/skeleton.css'
import 'fullcalendar/themes/classic/theme.css'
import 'fullcalendar/themes/classic/palette.css'
import { getUserSetting } from '../../../../utils/frontend_helpers.js'
import { getHolidays } from '../../../../utils/holiday.js'
import {
  dateOnlyFromLocalDate,
  getTimecardDateOnly,
} from '../../../../utils/timecardDate.js'

Template.calendar.onCreated(function calendarCreated() {
  dayjs.extend(utc)
  this.subscribe('myprojects', {})
  this.visibleRange = new ReactiveVar(null, (a, b) => a?.start.getTime() === b?.start.getTime()
    && a?.end.getTime() === b?.end.getTime())
  this.tcid = new ReactiveVar()
  this.selectedProjectId = new ReactiveVar()
  this.selectedDate = new ReactiveVar()
})

Template.calendar.onRendered(() => {
  const safeReplacer = (transform) => transform.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const templateInstance = Template.instance()
  templateInstance.calendarInitialized = new ReactiveVar(false)
  templateInstance.autorun(async () => {
    if (window.BootstrapLoaded.get()) {
      const { Calendar } = await import('fullcalendar')
      const interActionPlugin = await import('fullcalendar/interaction')
      const dayGridPlugin = await import('fullcalendar/daygrid')
      const classicThemePlugin = await import('fullcalendar/themes/classic')
      if (templateInstance.isDestroyed || templateInstance.calendar) return
      const { Draggable } = interActionPlugin
      templateInstance.draggable = new Draggable(document.querySelector('.js-project-container'), {
        itemSelector: '.drag',
      })
      const calendarEl = document.getElementById('cal')
      calendarEl.innerHTML = ''
      templateInstance.calendar = new Calendar(calendarEl, {
        plugins: [classicThemePlugin.default, dayGridPlugin.default, interActionPlugin.default],
        initialView: 'dayGridMonth',
        headerToolbar: {
          left: 'title',
          center: '',
          right: 'today prev,next',
        },
        droppable: true,
        // Keep the grid stable as bookings arrive. FullCalendar exposes overflow in a day popover.
        height: 'clamp(680px, 82vh, 1100px)',
        dayMaxEvents: true,
        timeZone: 'UTC', // Ensure consistent timezone usage
        now: dateOnlyFromLocalDate(new Date()),
        firstDay: getUserSetting('startOfWeek'),
        // FullCalendar fetches the optional holiday layer independently of bookings.
        events: async ({ start, end }) => {
          const years = new Set([start.getUTCFullYear(), new Date(+end - 1).getUTCFullYear()])
          const holidays = await Promise.all([...years].map(getHolidays))
          return holidays.flat().filter((holiday) => holiday.type === 'public').map((holiday) => ({
            title: holiday.name,
            start: holiday.date,
            allDay: true,
            display: 'background',
          }))
        },
        eventDidMount: (info) => {
          if (window.innerWidth >= 768) {
            let title = `${safeReplacer(info.event.title)}: ${info.event.extendedProps.hours} hours`
            if (info.event.id === '') {
              title = safeReplacer(info.event.title)
            }
            return {
              domNodes: $(info.el).tooltip({
                html: true,
                placement: 'right',
                trigger: 'hover',
                title: `<span>${title}</span>`,
              }),
            }
          }
          return ''
        },
        drop: function dropEvent(dropInfo) {
          templateInstance.tcid.set(undefined)
          templateInstance.selectedDate.set(dropInfo.dateStr)
          templateInstance.selectedProjectId.set($(dropInfo.draggedEl).data('project'))
          new Modal($('#edit-tc-entry-modal')[0], { focus: false }).show()
        },
        eventClick: (eventClickInfo) => {
          if (eventClickInfo.event.id !== '') {
            templateInstance.selectedDate.set(undefined)
            templateInstance.selectedProjectId.set(undefined)
            templateInstance.tcid.set(eventClickInfo.event.id)
            new Modal($('#edit-tc-entry-modal')[0], { focus: false }).show()
          }
        },
        dateClick: (dateClickInfo) => {
          templateInstance.tcid.set(undefined)
          templateInstance.selectedProjectId.set('all')
          templateInstance.selectedDate.set(dateClickInfo.dateStr)
          new Modal($('#edit-tc-entry-modal')[0], { focus: false }).show()
        },
        datesSet: (dateInfo) => {
          templateInstance.visibleRange.set({ start: dateInfo.start, end: dateInfo.end })
          FlowRouter.setQueryParams({ date: dayjs.utc(dateInfo.view.currentStart).format('YYYY-MM-DD') }) // Ensure consistent timezone usage
        },
      })
      templateInstance.calendar.render()
      templateInstance.calendarInitialized.set(true)
    }
  })
  templateInstance.autorun(() => {
    const range = templateInstance.visibleRange.get()
    if (!range || !templateInstance.calendarInitialized.get()) return
    const { start, end } = range
    // FullCalendar supplies an exclusive end. The publication uses an inclusive end.
    const userId = Meteor.userId()
    if (!userId) return
    const handle = templateInstance.subscribe('periodTimecards', {
      startDate: start, endDate: new Date(+end - 1), userId,
    })
    const events = handle.ready() ? Timecards.find({
      userId, date: { $gte: start, $lt: end },
    }).map((card) => ({
      id: card._id,
      title: card.task || '',
      start: getTimecardDateOnly(card),
      allDay: true,
      backgroundColor: hex2rgba(Projects.findOne(card.projectId)?.color || '#009688', 100),
      borderColor: 'rgba(255, 255, 255, 0)',
      extendedProps: { hours: card.hours },
    })) : []
    const calendar = templateInstance.calendar
    Tracker.nonreactive(() => calendar.batchRendering(() => {
      calendar.getEventSourceById('bookings')?.remove()
      calendar.addEventSource({ id: 'bookings', events })
    }))
  })
})

Template.calendar.helpers({
  projects() {
    return Projects.find(
      {
        $or: [{ archived: { $exists: false } }, { archived: false }],
      },
      { sort: { name: 1 } },
    )
  },
  tcid: () => Template.instance().tcid,
  selectedDate: () => Template.instance().selectedDate,
  selectedProjectId: () => Template.instance().selectedProjectId,
})

Template.calendar.onDestroyed(function calendarDestroyed() {
  this.draggable?.destroy()
  this.calendar?.destroy()
})
