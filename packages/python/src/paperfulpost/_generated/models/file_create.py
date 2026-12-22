from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field
import json
from .. import types

from ..types import UNSET, Unset

from ..models.file_create_purpose import FileCreatePurpose
from ..types import UNSET, Unset
from typing import cast

if TYPE_CHECKING:
  from ..models.metadata import Metadata





T = TypeVar("T", bound="FileCreate")



@_attrs_define
class FileCreate:
    """ 
        Attributes:
            file (str | Unset): An https URL we fetch once; or send the PDF itself as multipart file.
            purpose (FileCreatePurpose | Unset):  Default: FileCreatePurpose.DOCUMENT.
            metadata (Metadata | Unset): Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data.
                On signature requests, top-level string values can be filtered on.
     """

    file: str | Unset = UNSET
    purpose: FileCreatePurpose | Unset = FileCreatePurpose.DOCUMENT
    metadata: Metadata | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.metadata import Metadata # noqa: PLC0415
        file = self.file

        purpose: str | Unset = UNSET
        if not isinstance(self.purpose, Unset):
            purpose = self.purpose.value


        metadata: dict[str, Any] | Unset = UNSET
        if not isinstance(self.metadata, Unset):
            metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
        })
        if file is not UNSET:
            field_dict["file"] = file
        if purpose is not UNSET:
            field_dict["purpose"] = purpose
        if metadata is not UNSET:
            field_dict["metadata"] = metadata

        return field_dict


    def to_multipart(self) -> types.RequestFiles:
        from ..models.metadata import Metadata # noqa: PLC0415
        files: types.RequestFiles = []

        if not isinstance(self.file, Unset):
            files.append(("file", (None, str(self.file).encode(), "text/plain")))



        if not isinstance(self.purpose, Unset):
            files.append(("purpose",  (None, str(self.purpose.value).encode(), "text/plain")))



        if not isinstance(self.metadata, Unset):
            files.append(("metadata", (None, json.dumps( self.metadata.to_dict()).encode(), "application/json")))




        for prop_name, prop in self.additional_properties.items():
            files.append((prop_name, (None, str(prop).encode(), "text/plain")))



        return files


    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.metadata import Metadata # noqa: PLC0415
        d = dict(src_dict)
        file = d.pop("file", UNSET)

        _purpose = d.pop("purpose", UNSET)
        purpose: FileCreatePurpose | Unset
        if isinstance(_purpose,  Unset):
            purpose = UNSET
        else:
            purpose = FileCreatePurpose(_purpose)




        _metadata = d.pop("metadata", UNSET)
        metadata: Metadata | Unset
        if isinstance(_metadata,  Unset):
            metadata = UNSET
        else:
            metadata = Metadata.from_dict(_metadata)




        file_create = cls(
            file=file,
            purpose=purpose,
            metadata=metadata,
        )


        file_create.additional_properties = d
        return file_create

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
