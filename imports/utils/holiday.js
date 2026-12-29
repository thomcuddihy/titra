async function getHolidayCountries() {
  return new Promise((resolve, reject) => {
    Meteor.call('getHolidayCountries', {}, (error, result) => {
      if (error) {
        reject(error)
      }
      resolve(result)
    })
  })
}

async function getHolidayStates(country) {
  const c = country || ''
  return new Promise((resolve, reject) => {
    Meteor.call('getHolidayStates', { country: c }, (error, result) => {
      if (error) {
        reject(error)
      }
      resolve(result)
    })
  })
}

async function getHolidayRegions(country, state) {
  const c = country || ''
  const s = state || ''
  return new Promise((resolve, reject) => {
    Meteor.call('getHolidayRegions', { country: c, state: s }, (error, result) => {
      if (error) {
        reject(error)
      }
      resolve(result)
    })
  })
}

async function getHolidays(year) {
  try {
    const result = await Meteor.callAsync('getHolidays', year == null ? {} : { year })
    return Array.isArray(result) ? result : []
  } catch {
    // Holidays are optional decorations in Day, Week and Month views.
    console.warn('Holiday data unavailable. Showing time entries without holidays.')
    return []
  }
}

function checkHoliday(holidays, date) {
  const currentHolidays = []
  holidays.forEach((holiday) => {
    if (date >= holiday.start && date < holiday.end) {
      currentHolidays.push(holiday)
    }
  })
  return currentHolidays.length ? currentHolidays : false
}

export {
  getHolidayCountries, getHolidayStates, getHolidayRegions, getHolidays, checkHoliday,
}
