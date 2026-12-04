import { useCallback, useEffect, useState } from 'react'
import {
  getBurnedCalories, getCountWorkoutCalories, setCountWorkoutCalories, CALORIE_BUDGET_EVENT,
  type DayActivity,
} from '../lib/workoutCalories'

/** A day's workout calories plus the "add them to my calorie budget"
    choice (off unless the user turns it on). `bonus` is what to add to the
    day's calorie target — 0 while the option is off. */
export function useCalorieBudget(date: string) {
  const [activity, setActivity] = useState<DayActivity>({ kcal: 0, measured: true, minutes: 0, sessions: 0 })
  const [countBurned, setCountState] = useState(false)

  useEffect(() => {
    let alive = true
    const load = () => {
      Promise.all([getBurnedCalories(date), getCountWorkoutCalories()]).then(([a, c]) => {
        if (!alive) return
        setActivity(a)
        setCountState(c)
      })
    }
    load()
    const events = ['workout-saved', 'jeevan-data-changed', CALORIE_BUDGET_EVENT]
    events.forEach(e => window.addEventListener(e, load))
    return () => { alive = false; events.forEach(e => window.removeEventListener(e, load)) }
  }, [date])

  const setCountBurned = useCallback((on: boolean) => {
    setCountState(on)
    void setCountWorkoutCalories(on)
  }, [])

  return { activity, countBurned, setCountBurned, bonus: countBurned ? activity.kcal : 0 }
}
