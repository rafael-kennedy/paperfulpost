from enum import StrEnum

class FileCreatePurpose(StrEnum):
    DOCUMENT = "document"

    def __str__(self) -> str:
        return str(self.value)
