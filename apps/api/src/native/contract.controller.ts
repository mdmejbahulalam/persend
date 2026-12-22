// The published definitions native apps generate their clients from.
import { Controller, Get, Header } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { readFileSync } from "node:fs";
import { Public } from "../common/guards.js";

const read = (name: string) => readFileSync(new URL(`../../contract/${name}`, import.meta.url), "utf8");

@ApiTags("contract")
@Public()
@Controller()
export class ContractController {
  @Get("openapi.json") @Header("content-type", "application/json; charset=utf-8")
  openapi(): string {
    return read("openapi.json");
  }

  @Get("events.json") @Header("content-type", "application/json; charset=utf-8")
  events(): string {
    return read("events.json");
  }
}
