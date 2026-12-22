from enum import Enum

class FileCreatePurpose(str, Enum):
    DOCUMENT = "document"

    def __str__(self) -> str:
        return str(self.value)
