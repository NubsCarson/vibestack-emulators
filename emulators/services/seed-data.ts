import type { GoogleCalendarEvent, GoogleDraftRecord } from "./google.ts"
import type { GoogleEmailMessage } from "./google-mime.ts"

export const SEED_PHASE2 = {
  householdId: "local-home",
  grocery: {
    orderId: "groc-ord-seed-1",
    channel: "InstacartList",
    totalCents: 4820,
    deliveryAddress: "Harbor Market, Demo City",
    itemSkus: ["milk", "apples", "bread"]
  }
}

const date = "2026-12-14T09:00:00.000Z"
export function createSeedGoogleMessages(email: string): GoogleEmailMessage[] {
  return [{
    id:"m1", threadId:"t1", historyId:"99",
    from:"Maya Chen <maya@lantern.test>", to: email, subject:"Observatory open night",
    dateHeader: new Date(date).toUTCString(), internalDate: String(Date.parse(date)),
    messageIdHeader:"<m1@lantern.test>", snippet:"Meet at the observatory",
    body:"Would you like to meet at the Lantern Observatory on Friday at 6 pm?",
    labelIds:["INBOX","UNREAD"], attachments:[]
  }]
}
export function createSeedGoogleDrafts(): GoogleDraftRecord[] { return [] }
export function createSeedGoogleEvents(email: string, name: string): GoogleCalendarEvent[] {
  return [{
    id:"planning", calendarId:"primary", summary:"Planning meeting", location:"Design studio",
    status:"confirmed", etag:'"local-01"', eventType:"default", start:{dateTime:date},
    end:{dateTime:"2026-12-14T09:30:00.000Z"}, organizer:{email,displayName:name,self:true},
    created:date, updated:date, iCalUID:"planning@lantern.test"
  }]
}
