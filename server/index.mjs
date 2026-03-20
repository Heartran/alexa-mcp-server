import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
	adjustDeviceVolume,
	colorNames,
	getAllSensorData,
	getBedroomState,
	getDeviceVolumes,
	getDndStatus,
	getMusicStatus,
	listLights,
	listSmartHomeDevices,
	sendAnnouncement,
	setDeviceVolume,
	setDndStatus,
	setLightBrightness,
	setLightColor,
	setLightPower,
} from "./alexa-client.mjs";

const SERVER_NAME = "Alexa Home Automation";
const SERVER_VERSION = "1.0.0";

function toTextResult(payload, isError = false) {
	return {
		content: [
			{
				type: "text",
				text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2),
			},
		],
		...(isError ? { isError: true } : {}),
	};
}

function registerTools(server) {
	server.registerTool(
		"alexa_announce",
		{
			title: "Alexa Announce",
			description: "Send voice announcements to Alexa devices with smart suppression.",
			inputSchema: {
				name: z.string().describe("Target device name or 'everywhere' for all devices"),
				message: z.string().describe("The message to announce"),
			},
		},
		async ({ name, message }) => {
			try {
				const result = await sendAnnouncement({ name, message });
				return toTextResult({
					success: true,
					...result,
					announcement: { name, message },
				});
			} catch (error) {
				return toTextResult(
					`Announcement failed: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"get_bedroom_state",
		{
			title: "Bedroom State",
			description: "Get current bedroom temperature, illuminance, motion and light status.",
			inputSchema: {},
		},
		async () => {
			try {
				return toTextResult(await getBedroomState());
			} catch (error) {
				return toTextResult(
					`Bedroom state request failed: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"list_lights",
		{
			title: "List Lights",
			description: "Get all available smart lights and their capabilities.",
			inputSchema: {},
		},
		async () => {
			try {
				const result = await listLights();
				return toTextResult({
					count: result.lights.length,
					lights: result.lights,
					tip:
						result.lights.length === 1
							? "Since you have only one light, you can omit the 'id' parameter in other light commands."
							: "Use the 'id' field for specific light control, or omit it to control the first light.",
				});
			} catch (error) {
				return toTextResult(
					`Failed to list lights: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"set_light_power",
		{
			title: "Set Light Power",
			description: "Turn a smart light on or off.",
			inputSchema: {
				id: z.string().optional().describe("Light ID. If omitted, the first available light is used."),
				on: z.boolean().describe("Whether to turn the light on or off"),
				transitionMs: z
					.number()
					.min(0)
					.max(10000)
					.optional()
					.describe("Accepted for compatibility; Alexa applies the power change immediately."),
			},
		},
		async ({ id, on }) => {
			try {
				const result = await setLightPower({ id, on });
				return toTextResult({
					success: true,
					lightId: result.id,
					action: on ? "turned on" : "turned off",
					result,
					message: `Light ${on ? "turned on" : "turned off"} successfully`,
				});
			} catch (error) {
				return toTextResult(
					`Error controlling light power: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"set_light_brightness",
		{
			title: "Set Light Brightness",
			description: "Set smart light brightness from 0 to 100 percent.",
			inputSchema: {
				id: z.string().optional().describe("Light ID. If omitted, the first available light is used."),
				level: z.number().min(0).max(100).describe("Brightness level from 0 to 100"),
				transitionMs: z
					.number()
					.min(0)
					.max(10000)
					.optional()
					.describe("Accepted for compatibility; Alexa applies the change immediately."),
			},
		},
		async ({ id, level }) => {
			try {
				const result = await setLightBrightness({ id, level });
				return toTextResult({
					success: true,
					lightId: result.id,
					brightness: level,
					result,
					message: `Light brightness set to ${level}%`,
				});
			} catch (error) {
				return toTextResult(
					`Error setting light brightness: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"set_light_color",
		{
			title: "Set Light Color",
			description: "Set a smart light color by name or Kelvin temperature.",
			inputSchema: {
				id: z.string().optional().describe("Light ID. If omitted, the first available light is used."),
				mode: z.enum(["name", "tempK"]).describe("Color mode: named color or Kelvin temperature"),
				value: z
					.union([z.enum(colorNames), z.number().min(2200).max(6500)])
					.describe("Color name or Kelvin temperature"),
				transitionMs: z
					.number()
					.min(0)
					.max(10000)
					.optional()
					.describe("Accepted for compatibility; Alexa applies the change immediately."),
			},
		},
		async ({ id, mode, value }) => {
			try {
				const result = await setLightColor({ id, mode, value });
				return toTextResult({
					success: true,
					lightId: result.id,
					color: { mode, value },
					result,
					message: `Light color set to ${value} (${mode} mode)`,
				});
			} catch (error) {
				return toTextResult(
					`Error setting light color: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"get_music_status",
		{
			title: "Music Status",
			description: "Get current music playback status from Alexa.",
			inputSchema: {},
		},
		async () => {
			try {
				const result = await getMusicStatus();
				return toTextResult({
					isPlaying: result.isPlaying ?? false,
					track: {
						name: result.trackName ?? null,
						artist: result.artist ?? null,
						album: result.album ?? null,
						url: result.trackUrl ?? null,
					},
					provider: result.provider ?? null,
					progress: {
						current: result.mediaProgress ?? null,
						total: result.mediaLength ?? null,
						percentage:
							result.mediaProgress && result.mediaLength
								? Math.round((result.mediaProgress / result.mediaLength) * 100)
								: null,
					},
					coverUrl: result.coverUrl ?? null,
					lastUpdate: result.timeOfSample ?? new Date().toISOString(),
					summary: result.isPlaying
						? `Playing: ${result.trackName ?? "Unknown"} by ${result.artist ?? "Unknown Artist"} on ${result.provider ?? "Unknown"}`
						: "No music currently playing",
				});
			} catch (error) {
				return toTextResult(
					`Failed to get music status: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"get_device_volumes",
		{
			title: "Device Volumes",
			description: "Get current volume levels for all Alexa devices.",
			inputSchema: {},
		},
		async () => {
			try {
				return toTextResult((await getDeviceVolumes()) ?? { volumes: [] });
			} catch (error) {
				return toTextResult(
					`Get volumes failed: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"set_device_volume",
		{
			title: "Set Device Volume",
			description: "Set the absolute volume on an Alexa device.",
			inputSchema: {
				deviceType: z.string().optional().describe("Alexa device type identifier"),
				dsn: z.string().optional().describe("Alexa device serial number"),
				volume: z.number().min(0).max(100).describe("Target volume from 0 to 100"),
			},
		},
		async ({ deviceType, dsn, volume }) => {
			try {
				const result = await setDeviceVolume({ deviceType, dsn, volume });
				return toTextResult({
					success: true,
					...(result ?? {}),
					request: { deviceType, dsn, volume },
				});
			} catch (error) {
				return toTextResult(
					`Set volume failed: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"adjust_device_volume",
		{
			title: "Adjust Device Volume",
			description: "Adjust the current Alexa device volume by a delta.",
			inputSchema: {
				deviceType: z.string().optional().describe("Alexa device type identifier"),
				dsn: z.string().optional().describe("Alexa device serial number"),
				amount: z.number().min(-100).max(100).describe("Relative volume adjustment"),
			},
		},
		async ({ deviceType, dsn, amount }) => {
			try {
				const result = await adjustDeviceVolume({ deviceType, dsn, amount });
				return toTextResult({
					success: true,
					...(result ?? {}),
					request: { deviceType, dsn, amount },
				});
			} catch (error) {
				return toTextResult(
					`Adjust volume failed: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"get_all_sensor_data",
		{
			title: "All Sensor Data",
			description: "Get a full bedroom sensor snapshot.",
			inputSchema: {},
		},
		async () => {
			try {
				return toTextResult(await getAllSensorData());
			} catch (error) {
				return toTextResult(
					`Get sensor data failed: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"list_smarthome_devices",
		{
			title: "List Smart Home Devices",
			description: "List Alexa smart home devices, categories and capabilities.",
			inputSchema: {},
		},
		async () => {
			try {
				return toTextResult(await listSmartHomeDevices());
			} catch (error) {
				return toTextResult(
					`Failed to list smart home devices: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"get_dnd_status",
		{
			title: "Get DND Status",
			description: "Get Do Not Disturb status for Alexa devices.",
			inputSchema: {},
		},
		async () => {
			try {
				const result = await getDndStatus();
				return toTextResult({
					devices: result.devices ?? [],
					summary: {
						totalDevices: result.totalDevices ?? 0,
						dndEnabledDevices: result.enabledCount ?? 0,
						dndDisabledDevices: (result.totalDevices ?? 0) - (result.enabledCount ?? 0),
					},
					lastUpdate: result.lastUpdate ?? new Date().toISOString(),
				});
			} catch (error) {
				return toTextResult(
					`Failed to get DND status: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);

	server.registerTool(
		"set_dnd_status",
		{
			title: "Set DND Status",
			description: "Enable or disable Do Not Disturb on an Alexa device.",
			inputSchema: {
				deviceSerialNumber: z
					.string()
					.optional()
					.describe("Device serial number. If omitted, the primary Echo is used."),
				deviceType: z
					.string()
					.optional()
					.describe("Device type. If omitted, the primary Echo is used."),
				enabled: z.boolean().describe("Enable or disable Do Not Disturb"),
			},
		},
		async ({ deviceSerialNumber, deviceType, enabled }) => {
			try {
				const result = await setDndStatus({ deviceSerialNumber, deviceType, enabled });
				return toTextResult({
					success: result.success ?? true,
					message: result.message ?? `DND ${enabled ? "enabled" : "disabled"} successfully`,
					device: {
						serialNumber: result.deviceSerialNumber ?? deviceSerialNumber ?? null,
						deviceType: result.deviceType ?? deviceType ?? null,
						dndEnabled: result.dndEnabled ?? enabled,
					},
					lastUpdate: result.lastUpdate ?? new Date().toISOString(),
				});
			} catch (error) {
				return toTextResult(
					`Failed to set DND status: ${error instanceof Error ? error.message : "Unknown error"}`,
					true,
				);
			}
		},
	);
}

function registerPrompts(server) {
	server.registerPrompt(
		"announcement_template",
		{
			title: "Announcement Template",
			description: "Generate contextual announcement text based on urgency.",
			argsSchema: {
				situation: z
					.string()
					.describe("Situation requiring an announcement, for example bus arriving or reminder"),
				urgency: z
					.enum(["low", "medium", "high"])
					.describe("Urgency level affecting tone and phrasing"),
			},
		},
		({ situation, urgency }) => {
			let template = "";

			switch (urgency) {
				case "high":
					template = `URGENT: ${situation}. Please respond immediately.`;
					break;
				case "medium":
					template = `Attention: ${situation}. Please take action when convenient.`;
					break;
				default:
					template = `FYI: ${situation}. No immediate action required.`;
					break;
			}

			return {
				messages: [
					{
						role: "user",
						content: {
							type: "text",
							text: `Create an announcement for: ${template}`,
						},
					},
				],
			};
		},
	);
}

export function buildServer() {
	const server = new McpServer({
		name: SERVER_NAME,
		version: SERVER_VERSION,
	});

	registerTools(server);
	registerPrompts(server);

	return server;
}

export async function main() {
	const server = buildServer();
	const transport = new StdioServerTransport();
	await server.connect(transport);
}

const isDirectExecution =
	typeof process.argv[1] === "string" && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
	main().catch((error) => {
		console.error(
			`Failed to start ${SERVER_NAME}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
		);
		process.exit(1);
	});
}
