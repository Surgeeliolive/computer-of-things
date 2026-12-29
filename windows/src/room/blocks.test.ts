// Draws every lesson of every room once. A block that needs something its room doesn't have fails here,
// instead of on the learner's screen.
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { ROOMS } from '../data/majors'
import { Blocks } from './Blocks'

const rooms = Array.isArray(ROOMS) ? ROOMS : Object.values(ROOMS)

it('draws the lessons of every room without an error or a repeated key', () => {
  const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
  for (const room of rooms) {
    for (const task of room.tasks) {
      expect(() => renderToString(createElement(Blocks, { blocks: task.blocks, room })), `${room.id} ${task.id}`).not.toThrow()
    }
  }
  expect(complaints).not.toHaveBeenCalled()
})
