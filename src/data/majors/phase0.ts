// Phase 0, "What is a Computer?": free for everyone, and the same first step in every major and every build.
import type { CurriculumPhase, RoomContent } from '../../types/content'
import room01 from './phase0/room-01.json'

export const PHASE0: CurriculumPhase = {
  id: 'phase0',
  index: 0,
  stage: 0,
  title: 'What is a Computer?',
  subtitle: 'The shared first step: switches, memory, operating systems and networks',
  level: 'Foundation',
  weeks: 1,
  tier: 'free',
  outcomes: [
    'Explain how transistors become bits, bytes, numbers and text',
    'Describe what the CPU, RAM and storage each do, and how an SSD differs from a hard disk',
    'Say what an operating system does, and use a Linux shell to find and read files',
    'Explain how one computer finds another on a network, and what an open port is',
  ],
  capstone: 'Follow one key press from your finger to the screen, and name every part of the computer it passes through.',
  modules: [
    {
      id: 'phase0-m1',
      title: 'Computing from the Ground Up',
      summary: 'What a computer is, how electricity becomes information, and your first shell session.',
      topics: ['Transistors and binary', 'CPU, RAM and storage', 'Hard disks and SSDs', 'Operating systems', 'Basic networking'],
      security: 'Every attack targets input, processing, memory, storage or output. Learn the parts before you try to break them.',
      sources: ['ol-computers', 'ol-computing-it'],
      rooms: [{ id: 'room-01', title: 'Room 01: What is a Computer & Shell Basics', difficulty: 'Easy' }],
    },
  ],
}

export const PHASE0_ROOMS = [room01 as RoomContent]
