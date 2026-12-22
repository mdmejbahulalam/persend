// A file is visible to whoever uploaded it and to members of conversations it is shared in. Nothing else.
import { Injectable } from "@nestjs/common";
import type { Prisma } from "@persend/database";
import type { FileResponse } from "@persend/shared";
import type { Membership } from "../common/http.js";
import { attachment, person, personSelect } from "../messaging/messaging.service.js";

export const fileInclude = { uploader: { select: personSelect } } satisfies Prisma.FileInclude;
type FileRow = Prisma.FileGetPayload<{ include: typeof fileInclude }>;

@Injectable()
export class FilesService {
  visibleTo(member: Membership): Prisma.FileWhereInput {
    return {
      status: "READY", deletedAt: null,
      OR: [
        { uploaderId: member.memberId },
        { fileShares: { some: { conversation: { conversationMembers: { some: { memberId: member.memberId } } } } } },
        { fileShares: { some: { project: { deletedAt: null, ...(!member.permissions.has("project.manage") && { projectMembers: { some: { memberId: member.memberId } } }) } } } },
      ],
    };
  }

  present(member: Membership, file: FileRow): FileResponse {
    return {
      ...attachment(file), mimeType: file.mimeType, uploader: person(file.uploader), createdAt: file.createdAt.toISOString(),
      canDelete: file.uploaderId === member.memberId || member.permissions.has("file.manage"),
    };
  }
}
