import { ReactElement, useEffect, useState } from 'react'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../ui/dialog'
import { Input } from '../ui/input'
import type { Planner } from './usePlanner'

/** Asks for a small start on a task that keeps being put off. */
export function FirstStepDialog({ planner }: { planner: Planner }): ReactElement {
  const asked = planner.firstStepFor
  const [text, setText] = useState('')
  useEffect(() => {
    if (asked) setText('')
  }, [asked])
  const step = text.trim()
  return (
    <Dialog open={Boolean(asked)} onOpenChange={(open) => !open && planner.askFirstStep(null)}>
      <DialogContent className="sm:max-w-[400px]">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (!asked || !step) return
            planner.addFirstStep(asked.task, asked.dateKey, step)
            planner.askFirstStep(null)
          }}
        >
          <DialogHeader>
            <DialogTitle>What is the first small step?</DialogTitle>
            <DialogDescription>
              It goes first in today’s queue. “{asked?.task.text}” waits in the backlog.
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={text}
            maxLength={500}
            placeholder="Something you can do in 15 minutes"
            aria-label="First step"
            onChange={(event) => setText(event.target.value)}
          />
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => planner.askFirstStep(null)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!step}>
              Add to Today
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
