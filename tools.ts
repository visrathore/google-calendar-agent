import dotenv from "dotenv";
dotenv.config();

import { tool } from "@langchain/core/tools";
import { google } from "googleapis";
import z from "zod";
// import tokens from "./tokens.json";

const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URL,
);

oauth2Client.setCredentials({
  access_token: process.env.GOOGLE_ACCESS_TOKEN,
  refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
});

const calendar = google.calendar({ version: "v3", auth: oauth2Client });

type Params = {
  q: string;
  timeMin: string;
  timeMax: string;
};

export const getEventsTool = tool(
  async (params) => {
    //Google Calender logic goes here...

    /*
     * timeMin
     * timeMax
     * q
     */

    const { q, timeMin, timeMax } = params as Params;

    try {
      const response = await calendar.events.list({
        calendarId: "primary",
        q: q,
        timeMin,
        timeMax,
      });

      const result = response.data.items?.map((event) => {
        return {
          id: event.id,
          summary: event.summary,
          status: event.status,
          organiser: event.organizer,
          start: event.start,
          end: event.end,
          attendees: event.attendees,
          meetingLink: event.hangoutLink,
          eventType: event.eventType,
        };
      });

      return JSON.stringify(result);
    } catch (err) {
      console.log("Error", err);
    }

    return "Failed to connect to the calendar";
  },
  {
    name: "get-events",
    description: "Call to get the calender events",
    schema: z.object({
      q: z
        .string()
        .describe(
          "The query to be used to get events from google calender. It can be one of these values: summary, description, location, attendees display name, attendees email, organiser's name, organiser's email",
        ),
      timeMin: z.string().describe("The from datetime to get events."),
      timeMax: z.string().describe("The to datetime to get events."),
    }),
  },
);

type attendee = {
  email: string;
  displayName: string;
};

const createEventSchema = z.object({
  summary: z.string().describe("The title of the event"),
  start: z.object({
    dateTime: z.string().describe("The date time of start of the event."),
    timeZone: z.string().describe("Current IANA timezone string."),
  }),
  end: z.object({
    dateTime: z.string().describe("The date time of end of the event."),
    timeZone: z.string().describe("Current IANA timezone string."),
  }),
  attendees: z.array(
    z.object({
      email: z.string().describe("The email of the attendee"),
      displayName: z.string().describe("The name of the attendee."),
    }),
  ),
});

const updateEventSchema = createEventSchema.extend({
  eventId: z.string().describe("The Google Calendar event ID to update."),

  summary: createEventSchema.shape.summary.optional(),
  start: createEventSchema.shape.start.optional(),
  end: createEventSchema.shape.end.optional(),
  attendees: createEventSchema.shape.attendees.optional(),
});

const deleteCalendarSchema = z.object({
  eventId: z.string().describe("The id of the event"),
});

type UpdateEventData = z.infer<typeof updateEventSchema>;

type EventData = z.infer<typeof createEventSchema>;

type DeleteEventData = z.infer<typeof deleteCalendarSchema>;

export const createEventTool = tool(
  async (eventData: EventData) => {
    //Google Calender logic goes here...

    const { summary, start, end, attendees } = eventData;
    const res = await calendar.events.insert({
      calendarId: "vis.lpu.01@gmail.com",
      sendUpdates: "all",
      conferenceDataVersion: 1,
      requestBody: {
        summary,
        start,
        end,
        attendees,
        conferenceData: {
          createRequest: {
            requestId: crypto.randomUUID(),
            conferenceSolutionKey: {
              type: "hangoutsMeet",
            },
          },
        },
      },
    });

    if (res.statusText === "OK") return "The meeting has been created";

    return "Couldn't create a meeting";
  },
  {
    name: "create-event",
    description: "Call to create the calender events",
    schema: createEventSchema,
  },
);

export const updateEventTool = tool(
  async (eventData: UpdateEventData) => {
    const { eventId, ...updates } = eventData;

    try {
      const res = await calendar.events.patch({
        calendarId: "primary",
        sendUpdates: "all",
        eventId,
        requestBody: updates,
      });

      if (res.status === 200) return "The meeting updated successfully!";

      return "Couldn't update the meeting";
    } catch (err) {
      return "Failed to update the meeting";
    }
  },
  {
    name: "update-event",
    description: "Call to update the calendar events",
    schema: updateEventSchema,
  },
);

export const deleteEventTool = tool(
  async (eventData: DeleteEventData) => {
    const { eventId } = eventData;

    try {
      const res = await calendar.events.delete({
        calendarId: "primary",
        eventId,
        sendUpdates: "all",
      });

      if (res.status === 200) return "The meeting has been deleted!";

      return "Couldn't delete the meeting!";
    } catch (err) {
      return "Failed to delete the meeting";
    }
  },
  {
    name: "delete-event",
    description: "Call to delete the calendar events",
    schema: deleteCalendarSchema,
  },
);
