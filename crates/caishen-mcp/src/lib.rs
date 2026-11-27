pub mod backend;
pub mod catalog;
pub mod prompts;
pub mod protocol;
pub mod resources;
pub mod server;
pub mod stdio;

pub use backend::{McpBackend, McpBackendError, McpCallResult, RemoteMcpBackend};
pub use catalog::{all_tools, find_tool, McpToolDef, ToolDispatchKind};
pub use caishen_core::{
    MCP_PROMPT_COUNT, MCP_PROTOCOL_VERSION, MCP_REMOTE_PATH, MCP_RESOURCE_COUNT,
    MCP_SUPPORTED_PROTOCOL_VERSIONS, MCP_TOOL_COUNT,
};
pub use prompts::{all_prompts, get_prompt, McpPromptArgDef, McpPromptDef};
pub use protocol::{
    negotiate_protocol_version, zeroize_secret_json_fields, JsonRpcError, JsonRpcRequest,
    JsonRpcResponse, ERR_INTERNAL_ERROR, ERR_INVALID_PARAMS, ERR_INVALID_REQUEST,
    ERR_METHOD_NOT_FOUND, ERR_PARSE_ERROR, ERR_RESOURCE_NOT_FOUND,
};
pub use resources::{all_resources, read_resource, McpResourceDef};
pub use server::McpServer;
pub use stdio::{read_bounded_line, serve_stdio, MAX_STDIO_LINE_BYTES};
