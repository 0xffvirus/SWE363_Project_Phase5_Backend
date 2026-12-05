import Notification from '../models/Notification.js'

// In-app notification for one account. Pass an array to send several in one write.
export function notify(notes) {
  return Array.isArray(notes) ? Notification.insertMany(notes) : Notification.create(notes)
}
