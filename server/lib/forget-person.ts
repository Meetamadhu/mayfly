import { deleteChat } from "@/lib/chats";
import { removeDevicesOf } from "./push";

/** What is kept about a person outside Mayfly's main state, cleared once their account is deleted. Never throws. */
export async function forgetPerson(userId: string) {
  try {
    await deleteChat(userId);
    await removeDevicesOf(userId);
  } catch (error) {
    console.error("Couldn't clear a deleted account's chat and devices", error instanceof Error ? error.message : error);
  }
}
