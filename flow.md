Here is a line-by-line breakdown explaining what each part of your code does and why it was structured that way.

---

This is actually a very good first AI Agent project because it combines four important concepts:

LLM (Groq + LangChain)
Agent (LangGraph)
Tools (Google Calendar APIs)
Memory (Conversation State)

Instead of just explaining the code, I'll explain what problem every section solves, why it exists, what would happen if we removed it, and how the execution flows. This is how you'll remember it months later.

High Level Architecture
`                    User
                      │
                      ▼
              index.ts (Chat Loop)
                      │
                      ▼
          LangGraph Assistant Node
                      │
         "Can I answer myself?"
                      │
        ┌─────────────┴─────────────┐
        │                           │
       Yes                         No
        │                           │
        ▼                           ▼
   Respond to user            Call Tool
                                    │
                                    ▼
                             tools.ts
                                    │
                             Google Calendar
                                    │
                                    ▼
                             Tool Result
                                    │
                                    ▼
                            Assistant again
                                    │
                                    ▼
                              Final Answer`

This is the entire project in one diagram.

## 1. `server.ts` — Authentication Server

_This file runs an Express web server purely to handle Google OAuth2 authorization and get your access/refresh tokens._

### Environment Setup & Imports

- `import dotenv from "dotenv"; dotenv.config();`: Loads variables from `.env` into `process.env`. Needed so sensitive API credentials are not hardcoded.
- `import express from "express";`: Imports the Express library to handle HTTP requests.
- `import { google } from "googleapis";`: Imports Google's official Node.js SDK to interact with Google services.
- `const app = express();`: Creates an Express application instance to host endpoints.

### OAuth Client Initialization

- `const oauth2Client = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URL);`: Initializes the OAuth2 authentication handler using your app credentials and redirect URI registered in the Google Cloud Console.

### Auth Route (`/auth`)

- `app.get("/auth", (req, res) => {`: Creates a GET route at `/auth` that you visit in your browser to start login.
- `const scopes = ["[https://www.googleapis.com/auth/calendar](https://www.googleapis.com/auth/calendar)"];`: Defines what permissions the application is asking for (Google Calendar access).
- `const url = oauth2Client.generateAuthUrl({ access_type: "offline", prompt: "consent", scope: scopes });`: Generates a Google consent URL. `access_type: "offline"` and `prompt: "consent"` ensure Google returns a **Refresh Token** (critical for persistent access without re-authenticating repeatedly).
- `console.log(url);`: Prints the URL to the terminal for debugging.
- `res.redirect(url);`: Redirects the user's browser directly to Google's sign-in page.

### Callback Route (`/callback`)

- `app.get("/callback", async (req, res) => {`: Endpoint where Google sends the user back after login, containing a temporary code in the URL.
- `const code = req.query.code as string;`: Extracts the authorization `code` sent by Google from query parameters.
- `const { tokens } = await oauth2Client.getToken(code);`: Exchanges the authorization code for actual access tokens and refresh tokens via Google's servers.
- `console.log(tokens);`: Prints the tokens so you can copy/paste them into your `.env` file.
- `res.send("Connected, You can close this tab now.");`: Sends a success message to the browser window.

### Server Startup

- `app.listen(3600, () => console.log("Server is running on port 3600"));`: Starts listening on port `3600`.

---

## 2. `tools.ts` — Custom Google Calendar Tools for LangChain

_This file defines the functions (tools) that the AI model can dynamically decide to execute._

### Setup & Credentials

- `import { tool } from "@langchain/core/tools";`: Import for defining custom LangChain tools.
- `import { google } from "googleapis";`: Imports Google API SDK.
- `import z from "zod";`: Imports Zod, a schema validation library used to tell the AI what parameters each tool requires.
- `const oauth2Client = ...`: Re-initializes the Google OAuth2 client with credentials from environment variables.
- `oauth2Client.setCredentials({ access_token: ..., refresh_token: ... });`: Configures the client with saved user tokens so it can make authenticated requests without user interaction.
- `const calendar = google.calendar({ version: "v3", auth: oauth2Client });`: Creates a Google Calendar API client instance using version 3.

---

### Tool 1: `getEventsTool` (Read Events)

- `export const getEventsTool = tool(async (params) => { ... }, { name, description, schema });`: Defines a tool called `get-events`.
- **Execution Logic:**
- `const { q, timeMin, timeMax } = params as Params;`: Destructures input arguments passed automatically by the AI.
- `const response = await calendar.events.list({ calendarId: "primary", q, timeMin, timeMax });`: Calls Google Calendar API to fetch matching events.
- `const result = response.data.items?.map(...)`: Formats raw Google API responses into a lean object array to save LLM context tokens and reduce noise.
- `return JSON.stringify(result);`: Returns stringified JSON back to the AI model so it can read and analyze the events.
- `catch (err) { ... } return "Failed to connect to the calendar";`: Error safety net preventing application crashes if API calls fail.

- **Metadata & Schema Definition:**
- `name: "get-events"`: Name used internally by LangChain and the LLM.
- `description: "Call to get the calender events"`: Crucial context telling the LLM _when_ to choose this tool.
- `schema: z.object({ ... })`: Zod schema defining structure and expected types (`q`, `timeMin`, `timeMax`). Detailed `.describe()` text instructs the AI on _what format_ values must take (e.g., ISO dates).

---

### Schemas for Mutation Tools

- `const createEventSchema = z.object({ ... });`: Defines the strict structure required to create an event (title, start/end dates with timezones, list of attendee emails).
- `const updateEventSchema = createEventSchema.extend({ eventId: ... }).optional()`: Extends `createEventSchema` by adding `eventId` and making other fields optional, allowing partial updates to existing events.
- `const deleteCalendarSchema = z.object({ eventId: ... });`: Specifies that deleting an event requires only its `eventId`.

---

### Tool 2: `createEventTool`

- Calls `calendar.events.insert()`.
- `sendUpdates: "all"`: Instructs Google to send email notifications to attendees automatically.
- `conferenceDataVersion: 1` + `conferenceData: { ... }`: Tells Google to automatically attach a **Google Meet link** (`hangoutsMeet`) to the event using a uniquely generated `crypto.randomUUID()`.
- Returns text confirmation back to the AI agent.

---

### Tool 3: `updateEventTool`

- `const { eventId, ...updates } = eventData;`: Separates the target `eventId` from updated fields.
- Calls `calendar.events.patch()`: Applies partial updates without overwriting untouched fields.
- Returns success or error messages to the model.

---

### Tool 4: `deleteEventTool`

- Calls `calendar.events.delete()` passing `eventId`.
- `sendUpdates: "all"`: Notifies participants of cancellation.
- Returns plain string feedback to the AI model.

---

## 3. `index.ts` — Main AI Agent & Loop

_This file orchestrates the interaction between the LLM, the execution graph (LangGraph), and user CLI input._

### Initialization & Tool Binding

- `import { ChatGroq } from "@langchain/groq";`: Imports Groq integration to run fast open-source models.
- `import { END, StateGraph, MessagesAnnotation, MemorySaver } from "@langchain/langgraph";`: Imports core orchestration components from LangGraph.
- `const tools: any = [ createEventTool, getEventsTool, updateEventTool, deleteEventTool ];`: Aggregates created tools into an array.
- `const assistant = new ChatGroq({ model: "openai/gpt-oss-120b", temperature: 0 }).bindTools(tools);`:
- Initializes model via Groq with `temperature: 0` (minimizes creativity for predictable tool usage).
- `.bindTools(tools)` registers tool schemas with the model so it knows how and when to invoke them.

---

### Graph Nodes & Conditional Logic

- `async function callModel(state: typeof MessagesAnnotation.State)`: Node wrapper that sends current conversation history (`state.messages`) to the model and updates state with its output.
- `const toolNode = new ToolNode(tools);`: Prebuilt LangGraph node that automatically executes tool calls returned by the AI.
- `function shouldContinue(state: typeof MessagesAnnotation.State)`: Router logic.
- inspects `state.messages` for tool call requests (`lastMessage.tool_calls?.length`).
- Returns `"tools"` if the AI requests a tool execution; otherwise returns `"__end__"`.

---

### Building the LangGraph Execution Graph

- `const graph = new StateGraph(MessagesAnnotation)`: Instantiates a graph tracking state structured around messages.
- `.addNode("assistant", callModel)`: Registers the AI model node.
- `.addNode("tools", toolNode)`: Registers the tool execution node.
- `.addEdge("__start__", "assistant")`: Defines entry point into the model node.
- `.addEdge("tools", "assistant")`: Cycles tool execution results back to the model so it can formulate a final human response.
- `.addConditionalEdges("assistant", shouldContinue, { __end__: END, tools: "tools" });`: Evaluates `shouldContinue`. Routes flow to `tools` or terminates at `END`.

---

### Graph Compilation & Memory Persistence

- `const checkPointer = new MemorySaver();`: In-memory persistence engine keeping track of state context across execution loops.
- `const app = graph.compile({ checkpointer: checkPointer });`: Compiles graph into an executable application state machine.

---

### Interactive CLI Loop (`main` function)

- `let config = { configurable: { thread_id: "1" } };`: Session identifier enabling `checkPointer` to maintain context for user `1`.
- `const rl = readline.createInterface({ ... });`: Sets up standard terminal input/output reading.
- `while (true) { ... }`: Starts infinite loop to handle user commands until exit.
- `if (userInput === "bye") break;`: Terminates interactive session on `bye`.
- `const currentDateTime = ...`: Calculates ISO timestamp in user time zone (`sv-SE` locale provides `YYYY-MM-DD HH:mm:ss` format).
- `const timeZoneString = ...`: Retrieves local system time zone (e.g., `Asia/Kolkata`).
- `const result = await app.invoke({ messages: [ { role: "system", content: ... }, { role: "user", content: userInput } ] }, config);`:
- Injects local time and timezone into system prompt so the LLM correctly parses relative dates like "tomorrow at 3 PM".
- Appends user input and invokes the state graph asynchronously.

- `console.log("AI: ", result.messages[result.messages.length - 1]?.content);`: Outputs the AI's final text response.
- `rl.close();`: Closes terminal readline stream cleanly upon exit.

---

### Summary Execution Flow

```
User Prompt -> assistant Node -> Needs Tool?
                   |                  |
                   | Yes              | No
                   v                  v
               toolNode           Return Response
                   |
                   v
            assistant Node (Re-evaluates)

```
