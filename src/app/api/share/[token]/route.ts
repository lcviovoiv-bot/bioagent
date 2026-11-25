import { prisma } from "@/lib/db";
import { authorizeReplay, sessionOutputFiles } from "@/lib/shares/session-replay";
import { settingsError, settingsJson } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await params;
    const { task, share, options } = await authorizeReplay(req, token);
    const [messages, files] = await Promise.all([
      prisma.message.findMany({ where: { conversationId: task.id }, orderBy: { createdAt: "asc" },
        select: { id: true, role: true, content: true, createdAt: true } }),
      share.includeFiles ? sessionOutputFiles(task, options.fileIds) : Promise.resolve([]),
    ]);
    const previewFileIds = options.previewFileIds.filter(id => files.some(file => file.id === id));
    const activeFileId = options.activeFileId && previewFileIds.includes(options.activeFileId) ? options.activeFileId : null;
    return settingsJson({ title: task.title, includeFiles: share.includeFiles, messages,
      files: files.map(file => ({ id: file.id, name: file.name, size: Number(file.size), mime: file.mime,
        url: "/api/share/" + encodeURIComponent(token) + "/files/" + encodeURIComponent(file.id) })),
      previewFileIds, activeFileId,
    });
  } catch (error) { return settingsError(error); }
}
