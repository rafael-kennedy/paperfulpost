from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.request_log_object import RequestLogObject






T = TypeVar("T", bound="RequestLog")



@_attrs_define
class RequestLog:
    """ 
        Attributes:
            id (str):
            object_ (RequestLogObject):
            method (str):
            path (str):
            status (int):
            request_id (str):
            created (str):
     """

    id: str
    object_: RequestLogObject
    method: str
    path: str
    status: int
    request_id: str
    created: str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        id = self.id

        object_ = self.object_.value

        method = self.method

        path = self.path

        status = self.status

        request_id = self.request_id

        created = self.created


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "id": id,
            "object": object_,
            "method": method,
            "path": path,
            "status": status,
            "request_id": request_id,
            "created": created,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        id = d.pop("id")

        object_ = RequestLogObject(d.pop("object"))




        method = d.pop("method")

        path = d.pop("path")

        status = d.pop("status")

        request_id = d.pop("request_id")

        created = d.pop("created")

        request_log = cls(
            id=id,
            object_=object_,
            method=method,
            path=path,
            status=status,
            request_id=request_id,
            created=created,
        )


        request_log.additional_properties = d
        return request_log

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
